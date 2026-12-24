import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptAesGcm, encryptAesGcm, parseMasterKey } from "../src/vault/crypto.js";
import { TokenVault } from "../src/vault/store.js";
import { AccountLocks } from "../src/vault/locks.js";

const MASTER = Buffer.alloc(32, 9).toString("base64");

describe("vault crypto", () => {
  it("round-trips AES-GCM payloads", () => {
    const key = parseMasterKey(MASTER);
    const ct = encryptAesGcm("refresh-token-secret", key);
    expect(decryptAesGcm(ct, key)).toBe("refresh-token-secret");
  });

  it("rejects wrong key length", () => {
    expect(() => parseMasterKey(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});

describe("TokenVault", () => {
  let dir: string;
  let vault: TokenVault;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "mgm-vault-"));
    vault = new TokenVault({
      vaultMasterKey: MASTER,
      vaultPath: join(dir, "vault.enc.json"),
      softAccountCap: 2,
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores encrypted refresh tokens and lists public metadata only", async () => {
    const a = await vault.upsertAccount({
      email: "alpha@example.com",
      refreshToken: "rt-alpha",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
      label: "work",
    });
    expect(a.email).toBe("alpha@example.com");
    expect(a.isDefault).toBe(true);
    expect(a.scopePack).toBe("readonly");

    const listed = await vault.listAccounts();
    expect(listed).toHaveLength(1);
    expect(JSON.stringify(listed)).not.toContain("rt-alpha");

    const stored = await vault.getAccountByRef("work");
    expect(stored).toBeTruthy();
    expect(vault.decryptRefreshToken(stored!)).toBe("rt-alpha");
  });

  it("enforces soft account cap", async () => {
    await vault.upsertAccount({
      email: "a@example.com",
      refreshToken: "1",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    await vault.upsertAccount({
      email: "b@example.com",
      refreshToken: "2",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    await expect(
      vault.upsertAccount({
        email: "c@example.com",
        refreshToken: "3",
        scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
      }),
    ).rejects.toThrow(/soft cap/i);
  });

  it("allows reconnect (upsert) without counting as a new account", async () => {
    await vault.upsertAccount({
      email: "a@example.com",
      refreshToken: "old",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    await vault.upsertAccount({
      email: "a@example.com",
      refreshToken: "new",
      scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.send",
      ],
    });
    const stored = await vault.getAccountByRef("a@example.com");
    expect(vault.decryptRefreshToken(stored!)).toBe("new");
    expect((await vault.listAccounts())[0]?.scopePack).toBe("send");
  });

  it("disconnects and rotates default", async () => {
    await vault.upsertAccount({
      email: "a@example.com",
      refreshToken: "1",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    await vault.upsertAccount({
      email: "b@example.com",
      refreshToken: "2",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    await vault.disconnect("a@example.com");
    const accounts = await vault.listAccounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.email).toBe("b@example.com");
    expect(accounts[0]?.isDefault).toBe(true);
  });
});

describe("AccountLocks", () => {
  it("serializes concurrent work per account", async () => {
    const locks = new AccountLocks();
    const order: number[] = [];
    await Promise.all([
      locks.withLock("a", async () => {
        order.push(1);
        await new Promise((r) => setTimeout(r, 30));
        order.push(2);
      }),
      locks.withLock("a", async () => {
        order.push(3);
      }),
    ]);
    expect(order).toEqual([1, 2, 3]);
  });
});
