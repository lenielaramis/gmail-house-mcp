import { config as loadEnv } from "dotenv";
import { homedir } from "node:os";
import { join } from "node:path";

loadEnv();

export const SOFT_ACCOUNT_CAP = 25;

export type AppConfig = {
  googleClientId: string;
  googleClientSecret: string;
  oauthRedirectUri: string;
  publicBaseUrl: string;
  vaultMasterKey: string;
  vaultPath: string;
  port: number;
  host: string;
  softAccountCap: number;
};

function required(name: string, value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

export const GOOGLE_OAUTH_MISSING_MESSAGE =
  "Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.";

export function isGoogleConfigured(
  config: Pick<AppConfig, "googleClientId" | "googleClientSecret">,
): boolean {
  return Boolean(config.googleClientId?.trim() && config.googleClientSecret?.trim());
}

export function assertGoogleConfigured(
  config: Pick<AppConfig, "googleClientId" | "googleClientSecret">,
): void {
  if (!isGoogleConfigured(config)) {
    throw new Error(GOOGLE_OAUTH_MISSING_MESSAGE);
  }
}

export function loadConfig(options?: { requireGoogle?: boolean }): AppConfig {
  const requireGoogle = options?.requireGoogle ?? true;
  const publicBaseUrl = (
    process.env.PUBLIC_BASE_URL ?? `http://127.0.0.1:${process.env.PORT ?? "3000"}`
  ).replace(/\/$/, "");

  const oauthRedirectUri =
    process.env.OAUTH_REDIRECT_URI ?? `${publicBaseUrl}/oauth/callback`;

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  const vaultMasterKey = process.env.VAULT_MASTER_KEY?.trim() ?? "";

  if (requireGoogle) {
    required("GOOGLE_CLIENT_ID", googleClientId);
    required("GOOGLE_CLIENT_SECRET", googleClientSecret);
  }
  required("VAULT_MASTER_KEY", vaultMasterKey || undefined);

  return {
    googleClientId,
    googleClientSecret,
    oauthRedirectUri,
    publicBaseUrl,
    vaultMasterKey,
    vaultPath:
      process.env.VAULT_PATH?.trim() ||
      join(homedir(), ".multi-gmail-mcp", "vault.enc.json"),
    port: Number(process.env.PORT ?? "3000"),
    host: process.env.HOST?.trim() || "0.0.0.0",
    softAccountCap: Number(process.env.SOFT_ACCOUNT_CAP ?? SOFT_ACCOUNT_CAP),
  };
}

/** Config loader for unit tests that only need the vault. */
export function loadVaultOnlyConfig(overrides?: Partial<AppConfig>): AppConfig {
  return {
    googleClientId: "",
    googleClientSecret: "",
    oauthRedirectUri: "http://127.0.0.1:3000/oauth/callback",
    publicBaseUrl: "http://127.0.0.1:3000",
    vaultMasterKey:
      overrides?.vaultMasterKey ??
      process.env.VAULT_MASTER_KEY ??
      Buffer.alloc(32, 7).toString("base64"),
    vaultPath: overrides?.vaultPath ?? "/tmp/multi-gmail-mcp-test-vault.enc.json",
    port: 3000,
    host: "127.0.0.1",
    softAccountCap: overrides?.softAccountCap ?? SOFT_ACCOUNT_CAP,
    ...overrides,
  };
}
