import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { AppConfig } from "../config.js";
import { describeScopePack } from "../security/scopes.js";
import { decryptAesGcm, encryptAesGcm, parseMasterKey } from "./crypto.js";
import type { AccountPublic, StoredAccount, VaultDocument } from "./types.js";

const EMPTY: VaultDocument = { version: 1, accounts: [] };

export class TokenVault {
  private readonly masterKey: Buffer;
  private readonly path: string;
  private readonly softCap: number;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(config: Pick<AppConfig, "vaultMasterKey" | "vaultPath" | "softAccountCap">) {
    this.masterKey = parseMasterKey(config.vaultMasterKey);
    this.path = config.vaultPath;
    this.softCap = config.softAccountCap;
  }

  get softAccountCap(): number {
    return this.softCap;
  }

  private async readDoc(): Promise<VaultDocument> {
    try {
      const raw = await readFile(this.path, "utf8");
      const parsed = JSON.parse(raw) as {
        version: 1;
        ciphertext: string;
      };
      if (parsed.version !== 1 || typeof parsed.ciphertext !== "string") {
        throw new Error("Unrecognized vault file format");
      }
      const plaintext = decryptAesGcm(parsed.ciphertext, this.masterKey);
      const doc = JSON.parse(plaintext) as VaultDocument;
      if (doc.version !== 1 || !Array.isArray(doc.accounts)) {
        throw new Error("Corrupt vault document");
      }
      return doc;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        return structuredClone(EMPTY);
      }
      throw err;
    }
  }

  private async writeDoc(doc: VaultDocument): Promise<void> {
    const plaintext = JSON.stringify(doc);
    const ciphertext = encryptAesGcm(plaintext, this.masterKey);
    const envelope = JSON.stringify({ version: 1 as const, ciphertext }, null, 2);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, envelope, { mode: 0o600 });
    await rename(tmp, this.path);
  }

  private enqueueWrite(fn: () => Promise<void>): Promise<void> {
    const run = this.writeChain.then(fn, fn);
    this.writeChain = run.catch(() => undefined);
    return run;
  }

  private toPublic(account: StoredAccount): AccountPublic {
    return {
      id: account.id,
      email: account.email,
      label: account.label,
      scopes: account.scopes,
      scopePack: describeScopePack(account.scopes),
      isDefault: Boolean(account.isDefault),
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      lastRefreshAt: account.lastRefreshAt,
    };
  }

  async listAccounts(): Promise<AccountPublic[]> {
    const doc = await this.readDoc();
    return doc.accounts.map((a) => this.toPublic(a));
  }

  async getAccountByRef(ref: string): Promise<StoredAccount | undefined> {
    const doc = await this.readDoc();
    const needle = ref.trim().toLowerCase();
    return doc.accounts.find(
      (a) =>
        a.id === ref ||
        a.email.toLowerCase() === needle ||
        (a.label?.toLowerCase() === needle),
    );
  }

  async getDefaultAccount(): Promise<StoredAccount | undefined> {
    const doc = await this.readDoc();
    return doc.accounts.find((a) => a.isDefault) ?? doc.accounts[0];
  }

  async upsertAccount(input: {
    email: string;
    refreshToken: string;
    scopes: string[];
    label?: string;
  }): Promise<AccountPublic> {
    let result!: AccountPublic;
    await this.enqueueWrite(async () => {
      const doc = await this.readDoc();
      const email = input.email.toLowerCase();
      const existing = doc.accounts.find((a) => a.email.toLowerCase() === email);
      const now = new Date().toISOString();
      const refreshTokenEnc = encryptAesGcm(input.refreshToken, this.masterKey);

      if (existing) {
        existing.refreshTokenEnc = refreshTokenEnc;
        existing.scopes = input.scopes;
        existing.updatedAt = now;
        if (input.label !== undefined) existing.label = input.label;
        result = this.toPublic(existing);
      } else {
        if (doc.accounts.length >= this.softCap) {
          throw new Error(
            `Account soft cap reached (${this.softCap}). Disconnect an account before adding another.`,
          );
        }
        const account: StoredAccount = {
          id: randomUUID(),
          email,
          label: input.label,
          scopes: input.scopes,
          refreshTokenEnc,
          createdAt: now,
          updatedAt: now,
          isDefault: doc.accounts.length === 0,
        };
        doc.accounts.push(account);
        result = this.toPublic(account);
      }
      await this.writeDoc(doc);
    });
    return result;
  }

  async disconnect(ref: string): Promise<AccountPublic | undefined> {
    let removed: AccountPublic | undefined;
    await this.enqueueWrite(async () => {
      const doc = await this.readDoc();
      const needle = ref.trim().toLowerCase();
      const idx = doc.accounts.findIndex(
        (a) =>
          a.id === ref ||
          a.email.toLowerCase() === needle ||
          a.label?.toLowerCase() === needle,
      );
      if (idx < 0) return;
      const [account] = doc.accounts.splice(idx, 1);
      removed = this.toPublic(account);
      if (account.isDefault && doc.accounts[0]) {
        doc.accounts[0].isDefault = true;
      }
      await this.writeDoc(doc);
    });
    return removed;
  }

  async setDefault(ref: string): Promise<AccountPublic> {
    let result!: AccountPublic;
    await this.enqueueWrite(async () => {
      const doc = await this.readDoc();
      const needle = ref.trim().toLowerCase();
      const target = doc.accounts.find(
        (a) =>
          a.id === ref ||
          a.email.toLowerCase() === needle ||
          a.label?.toLowerCase() === needle,
      );
      if (!target) {
        throw new Error(`Unknown account: ${ref}`);
      }
      for (const a of doc.accounts) {
        a.isDefault = a.id === target.id;
      }
      target.updatedAt = new Date().toISOString();
      result = this.toPublic(target);
      await this.writeDoc(doc);
    });
    return result;
  }

  decryptRefreshToken(account: StoredAccount): string {
    return decryptAesGcm(account.refreshTokenEnc, this.masterKey);
  }

  async touchRefresh(accountId: string): Promise<void> {
    await this.enqueueWrite(async () => {
      const doc = await this.readDoc();
      const account = doc.accounts.find((a) => a.id === accountId);
      if (!account) return;
      account.lastRefreshAt = new Date().toISOString();
      account.updatedAt = account.lastRefreshAt;
      await this.writeDoc(doc);
    });
  }

  async rotateRefreshToken(accountId: string, refreshToken: string): Promise<void> {
    await this.enqueueWrite(async () => {
      const doc = await this.readDoc();
      const account = doc.accounts.find((a) => a.id === accountId);
      if (!account) return;
      account.refreshTokenEnc = encryptAesGcm(refreshToken, this.masterKey);
      account.lastRefreshAt = new Date().toISOString();
      account.updatedAt = account.lastRefreshAt;
      await this.writeDoc(doc);
    });
  }
}
