import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountManager } from "../src/accounts/manager.js";
import type { GmailBackend } from "../src/backend/types.js";
import { GoogleOAuth } from "../src/oauth/google.js";
import { TokenVault } from "../src/vault/store.js";
import type { AppConfig } from "../src/config.js";

const MASTER = Buffer.alloc(32, 3).toString("base64");

function config(vaultPath: string): AppConfig {
  return {
    googleClientId: "cid",
    googleClientSecret: "csec",
    oauthRedirectUri: "http://127.0.0.1:3000/oauth/callback",
    publicBaseUrl: "http://127.0.0.1:3000",
    vaultMasterKey: MASTER,
    vaultPath,
    port: 3000,
    host: "127.0.0.1",
    softAccountCap: 25,
  };
}

const noopBackend: GmailBackend = {
  searchMessages: vi.fn(),
  getMessage: vi.fn(),
  getThread: vi.fn(),
  createDraft: vi.fn(),
  sendMessage: vi.fn(),
  listLabels: vi.fn(),
  modifyLabels: vi.fn(),
};

describe("account routing", () => {
  let dir: string;
  let manager: AccountManager;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mgm-route-"));
    const cfg = config(join(dir, "vault.enc.json"));
    const vault = new TokenVault(cfg);
    await vault.upsertAccount({
      email: "alpha@example.com",
      refreshToken: "rt-a",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
      label: "personal",
    });
    await vault.upsertAccount({
      email: "beta@example.com",
      refreshToken: "rt-b",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
      label: "work",
    });
    await vault.setDefault("beta@example.com");
    manager = new AccountManager(cfg, vault, new GoogleOAuth(cfg), noopBackend);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("resolves by email, label, and id without cross-account leakage", async () => {
    const byEmail = await manager.resolveAccount("alpha@example.com");
    const byLabel = await manager.resolveAccount("work");
    expect(byEmail.email).toBe("alpha@example.com");
    expect(byLabel.email).toBe("beta@example.com");

    const byId = await manager.resolveAccount(byEmail.id);
    expect(byId.email).toBe("alpha@example.com");
    expect(byId.id).not.toBe(byLabel.id);
  });

  it("falls back to default when account omitted", async () => {
    const def = await manager.resolveAccount(undefined);
    expect(def.email).toBe("beta@example.com");
  });

  it("rejects unknown account refs", async () => {
    await expect(manager.resolveAccount("missing@example.com")).rejects.toThrow(/Unknown account/);
  });

  it("does not search other accounts for message ids (contract)", async () => {
    // Routing contract: callers must resolve account first; backend is never
    // asked to fan-out by message id. Verify resolve stays account-scoped.
    const a = await manager.resolveAccount("personal");
    const b = await manager.resolveAccount("work");
    expect(a.id).not.toBe(b.id);
    expect(noopBackend.getMessage).not.toHaveBeenCalled();
  });
});
