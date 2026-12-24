import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountManager } from "../src/accounts/manager.js";
import type { GmailBackend } from "../src/backend/types.js";
import {
  GOOGLE_OAUTH_MISSING_MESSAGE,
  loadConfig,
  loadVaultOnlyConfig,
} from "../src/config.js";
import { createHttpApp } from "../src/httpApp.js";
import { GoogleOAuth } from "../src/oauth/google.js";
import { TokenVault } from "../src/vault/store.js";

const MASTER = Buffer.alloc(32, 5).toString("base64");

const noopBackend: GmailBackend = {
  searchMessages: async () => ({ messages: [] }),
  getMessage: async () => ({ id: "m", threadId: "t" }),
  getThread: async () => ({ id: "t" }),
  createDraft: async () => ({ id: "d", message: { id: "m", threadId: "t" } }),
  sendMessage: async () => ({ id: "m", threadId: "t" }),
  listLabels: async () => [],
  modifyLabels: async () => ({ id: "m", threadId: "t" }),
};

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      server.close((err) => (err ? reject(err) : resolve(address.port)));
    });
    server.on("error", reject);
  });
}

async function mcpPost(port: number, body: unknown): Promise<unknown> {
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`Non-JSON MCP response (${res.status}): ${text.slice(0, 400)}`);
  }
}

function toolText(payload: unknown): string {
  const result = payload as {
    result?: { content?: Array<{ text?: string }>; isError?: boolean };
    error?: { message?: string };
  };
  if (result.error?.message) return result.error.message;
  return result.result?.content?.[0]?.text ?? JSON.stringify(payload);
}

describe("startup without Google credentials", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    for (const key of Object.keys(process.env)) {
      if (!(key in originalEnv)) delete process.env[key];
    }
    Object.assign(process.env, originalEnv);
  });

  it("loads config without Google credentials when requireGoogle is false", () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    process.env.VAULT_MASTER_KEY = MASTER;
    const config = loadConfig({ requireGoogle: false });
    expect(config.googleClientId).toBe("");
    expect(config.googleClientSecret).toBe("");
    expect(config.vaultMasterKey).toBe(MASTER);
  });

  it("serves /health without Google credentials", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mgm-health-"));
    const config = loadVaultOnlyConfig({ vaultPath: join(dir, "vault.enc.json") });
    const vault = new TokenVault(config);
    const manager = new AccountManager(config, vault, new GoogleOAuth(config), noopBackend);
    const app = createHttpApp(manager);
    const port = await freePort();
    const server = app.listen(port, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        ok: true,
        name: "multi-gmail-mcp",
        googleConfigured: false,
      });
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("fails mail tools and OAuth connect clearly when Google credentials are missing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mgm-nogoogle-"));
    const config = loadVaultOnlyConfig({ vaultPath: join(dir, "vault.enc.json") });
    const vault = new TokenVault(config);
    await vault.upsertAccount({
      email: "alpha@example.com",
      refreshToken: "rt-a",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    });
    const manager = new AccountManager(config, vault, new GoogleOAuth(config), noopBackend);
    const account = await manager.resolveAccount("alpha@example.com");

    expect(() => manager.beginConnect()).toThrow(GOOGLE_OAUTH_MISSING_MESSAGE);
    await expect(manager.getAccessToken(account)).rejects.toThrow(GOOGLE_OAUTH_MISSING_MESSAGE);

    const app = createHttpApp(manager);
    const port = await freePort();
    const server = app.listen(port, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const connect = await mcpPost(port, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "connect_account", arguments: {} },
      });
      expect(toolText(connect)).toContain(GOOGLE_OAUTH_MISSING_MESSAGE);

      const search = await mcpPost(port, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "search_messages",
          arguments: { query: "in:inbox", account: "alpha@example.com" },
        },
      });
      expect(toolText(search)).toContain(GOOGLE_OAUTH_MISSING_MESSAGE);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("HTTP confirmed send", () => {
  it("keeps confirm tokens across separate POST /mcp requests", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mgm-send-"));
    const config = loadVaultOnlyConfig({ vaultPath: join(dir, "vault.enc.json") });
    const vault = new TokenVault(config);
    await vault.upsertAccount({
      email: "alpha@example.com",
      refreshToken: "rt-a",
      scopes: ["https://www.googleapis.com/auth/gmail.send"],
    });
    const manager = new AccountManager(config, vault, new GoogleOAuth(config), noopBackend);
    const app = createHttpApp(manager);
    const port = await freePort();
    const server = app.listen(port, "127.0.0.1");
    try {
      await new Promise<void>((resolve) => server.once("listening", resolve));
      const staged = await mcpPost(port, {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "send_message",
          arguments: {
            account: "alpha@example.com",
            to: ["dest@example.com"],
            subject: "Hello",
            body_text: "Confirm me",
          },
        },
      });
      const stagedText = toolText(staged);
      expect(stagedText).toContain("awaiting_confirmation");
      const tokenMatch = stagedText.match(/"confirm_token":\s*"([^"]+)"/);
      expect(tokenMatch?.[1]).toBeTruthy();
      const confirmToken = tokenMatch![1];

      const peeked = await mcpPost(port, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "send_message",
          arguments: { confirm_token: confirmToken },
        },
      });
      const peekedText = toolText(peeked);
      expect(peekedText).not.toContain("Unknown or expired confirm_token");
      expect(peekedText).toContain("awaiting_confirmation");
      expect(peekedText).toContain(confirmToken);

      const confirmed = await mcpPost(port, {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "send_message",
          arguments: { confirm_token: confirmToken, confirm: true },
        },
      });
      const confirmedText = toolText(confirmed);
      expect(confirmedText).not.toContain("Unknown or expired confirm_token");
      expect(confirmedText).toContain(GOOGLE_OAUTH_MISSING_MESSAGE);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("process startup", () => {
  let child: ChildProcess | undefined;
  let dir: string | undefined;

  afterEach(async () => {
    if (child && !child.killed) {
      child.kill("SIGTERM");
      await new Promise((resolve) => child?.once("exit", resolve));
    }
    child = undefined;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("boots the HTTP server and answers /health without Google credentials", async () => {
    dir = await mkdtemp(join(tmpdir(), "mgm-boot-"));
    const port = await freePort();
    child = spawn(
      process.execPath,
      [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), "src/index.ts", "--http"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          VAULT_MASTER_KEY: MASTER,
          VAULT_PATH: join(dir, "vault.enc.json"),
          PORT: String(port),
          HOST: "127.0.0.1",
          PUBLIC_BASE_URL: `http://127.0.0.1:${port}`,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const started = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 8000);
      const onData = (chunk: Buffer) => {
        if (String(chunk).includes("HTTP listening")) {
          clearTimeout(timer);
          resolve(true);
        }
      };
      child?.stderr?.on("data", onData);
      child?.once("exit", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    expect(started).toBe(true);

    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      googleConfigured: false,
    });
  });
});
