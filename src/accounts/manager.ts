import { assertGoogleConfigured, type AppConfig } from "../config.js";
import type { GmailBackend } from "../backend/types.js";
import { GoogleOAuth } from "../oauth/google.js";
import type { ScopePack } from "../security/scopes.js";
import { AccountLocks } from "../vault/locks.js";
import { TokenVault } from "../vault/store.js";
import type { AccountPublic, StoredAccount } from "../vault/types.js";
import { log } from "../logging.js";

type CachedAccess = {
  accessToken: string;
  expiresAt: number;
};

export class AccountManager {
  readonly vault: TokenVault;
  readonly oauth: GoogleOAuth;
  readonly backend: GmailBackend;
  readonly locks = new AccountLocks();
  private readonly accessCache = new Map<string, CachedAccess>();

  constructor(
    readonly config: AppConfig,
    vault: TokenVault,
    oauth: GoogleOAuth,
    backend: GmailBackend,
  ) {
    this.vault = vault;
    this.oauth = oauth;
    this.backend = backend;
  }

  listAccounts(): Promise<AccountPublic[]> {
    return this.vault.listAccounts();
  }

  beginConnect(options?: { pack?: ScopePack; label?: string }) {
    return this.oauth.beginConnect(options);
  }

  async completeOAuth(state: string, code: string): Promise<AccountPublic> {
    assertGoogleConfigured(this.config);
    const pending = this.oauth.takePending(state);
    if (!pending) {
      throw new Error("Unknown or expired OAuth state. Start connect_account again.");
    }
    const { tokens, user } = await this.oauth.exchangeCode(code, pending);
    if (!tokens.refresh_token) {
      throw new Error(
        "Google did not return a refresh_token. Ensure prompt=consent and access_type=offline, then retry.",
      );
    }
    const scopes = (tokens.scope ?? pending.scopes.join(" ")).split(/\s+/).filter(Boolean);
    const account = await this.vault.upsertAccount({
      email: user.email,
      refreshToken: tokens.refresh_token,
      scopes,
      label: pending.label,
    });
    this.accessCache.set(account.id, {
      accessToken: tokens.access_token,
      expiresAt: Date.now() + tokens.expires_in * 1000 - 60_000,
    });
    log.info("Connected Gmail account", { email: account.email, id: account.id });
    return account;
  }

  async disconnect(ref: string): Promise<AccountPublic | undefined> {
    const account = await this.vault.getAccountByRef(ref);
    if (!account) return undefined;
    try {
      const refresh = this.vault.decryptRefreshToken(account);
      await this.oauth.revokeToken(refresh);
    } catch (err) {
      log.warn("Revoke failed during disconnect; removing vault row anyway", {
        email: account.email,
        error: String(err),
      });
    }
    this.accessCache.delete(account.id);
    return this.vault.disconnect(ref);
  }

  setDefault(ref: string): Promise<AccountPublic> {
    return this.vault.setDefault(ref);
  }

  async resolveAccount(accountRef?: string): Promise<StoredAccount> {
    if (accountRef?.trim()) {
      const account = await this.vault.getAccountByRef(accountRef);
      if (!account) {
        throw new Error(
          `Unknown account "${accountRef}". Call list_accounts and pass email, label, or id.`,
        );
      }
      return account;
    }
    const def = await this.vault.getDefaultAccount();
    if (!def) {
      throw new Error("No Gmail accounts connected. Call connect_account first.");
    }
    return def;
  }

  /**
   * Resolve access token for an account. Message/thread IDs are never looked up
   * across accounts — callers must already have selected the account.
   */
  async getAccessToken(account: StoredAccount): Promise<string> {
    assertGoogleConfigured(this.config);
    const cached = this.accessCache.get(account.id);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.accessToken;
    }
    return this.locks.withLock(account.id, async () => {
      const again = this.accessCache.get(account.id);
      if (again && again.expiresAt > Date.now()) {
        return again.accessToken;
      }
      const refreshToken = this.vault.decryptRefreshToken(account);
      try {
        const tokens = await this.oauth.refreshAccessToken(refreshToken);
        if (tokens.refresh_token) {
          await this.vault.rotateRefreshToken(account.id, tokens.refresh_token);
        } else {
          await this.vault.touchRefresh(account.id);
        }
        this.accessCache.set(account.id, {
          accessToken: tokens.access_token,
          expiresAt: Date.now() + tokens.expires_in * 1000 - 60_000,
        });
        return tokens.access_token;
      } catch (err) {
        this.accessCache.delete(account.id);
        throw new Error(
          `Refresh failed for ${account.email}. Reconnect with connect_account. (${String(err)})`,
        );
      }
    });
  }
}
