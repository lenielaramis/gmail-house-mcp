import type { AppConfig } from "../config.js";
import { assertNoFullMailboxScope, scopesForPack, type ScopePack } from "../security/scopes.js";
import { codeChallengeS256, generateCodeVerifier, generateState } from "./pkce.js";

export type PendingOAuth = {
  state: string;
  codeVerifier: string;
  scopes: string[];
  pack: ScopePack;
  label?: string;
  createdAt: number;
};

export type GoogleTokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
  id_token?: string;
};

export type GoogleUserInfo = {
  email: string;
  sub: string;
  name?: string;
};

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export class GoogleOAuth {
  private readonly pending = new Map<string, PendingOAuth>();

  constructor(private readonly config: AppConfig) {}

  beginConnect(options?: { pack?: ScopePack; label?: string }): {
    authorizationUrl: string;
    state: string;
  } {
    if (!this.config.googleClientId || !this.config.googleClientSecret) {
      throw new Error(
        "Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
      );
    }
    const pack = options?.pack ?? "send";
    const scopes = scopesForPack(pack);
    assertNoFullMailboxScope(scopes);
    const state = generateState();
    const codeVerifier = generateCodeVerifier();
    this.pending.set(state, {
      state,
      codeVerifier,
      scopes,
      pack,
      label: options?.label,
      createdAt: Date.now(),
    });
    this.gc();

    const params = new URLSearchParams({
      client_id: this.config.googleClientId,
      redirect_uri: this.config.oauthRedirectUri,
      response_type: "code",
      scope: scopes.join(" "),
      access_type: "offline",
      prompt: "consent select_account",
      include_granted_scopes: "true",
      state,
      code_challenge: codeChallengeS256(codeVerifier),
      code_challenge_method: "S256",
    });

    return {
      authorizationUrl: `${AUTH_URL}?${params.toString()}`,
      state,
    };
  }

  takePending(state: string): PendingOAuth | undefined {
    const pending = this.pending.get(state);
    if (pending) this.pending.delete(state);
    return pending;
  }

  async exchangeCode(code: string, pending: PendingOAuth): Promise<{
    tokens: GoogleTokenResponse;
    user: GoogleUserInfo;
  }> {
    const body = new URLSearchParams({
      client_id: this.config.googleClientId,
      client_secret: this.config.googleClientSecret,
      code,
      code_verifier: pending.codeVerifier,
      grant_type: "authorization_code",
      redirect_uri: this.config.oauthRedirectUri,
    });
    const tokens = await this.postToken(body);
    const user = await this.fetchUserInfo(tokens.access_token);
    return { tokens, user };
  }

  async refreshAccessToken(refreshToken: string): Promise<GoogleTokenResponse> {
    const body = new URLSearchParams({
      client_id: this.config.googleClientId,
      client_secret: this.config.googleClientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });
    return this.postToken(body);
  }

  async revokeToken(token: string): Promise<void> {
    try {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
    } catch {
      // Best-effort revoke; vault row is still removed by caller.
    }
  }

  private async postToken(body: URLSearchParams): Promise<GoogleTokenResponse> {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const json = (await res.json()) as GoogleTokenResponse & { error?: string; error_description?: string };
    if (!res.ok) {
      throw new Error(
        `Google token error: ${json.error ?? res.status} ${json.error_description ?? ""}`.trim(),
      );
    }
    return json;
  }

  private async fetchUserInfo(accessToken: string): Promise<GoogleUserInfo> {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      throw new Error(`Failed to fetch Google userinfo (${res.status})`);
    }
    const json = (await res.json()) as GoogleUserInfo;
    if (!json.email) {
      throw new Error("Google userinfo did not include email");
    }
    return json;
  }

  private gc(): void {
    const maxAgeMs = 15 * 60 * 1000;
    const now = Date.now();
    for (const [state, pending] of this.pending) {
      if (now - pending.createdAt > maxAgeMs) this.pending.delete(state);
    }
  }
}
