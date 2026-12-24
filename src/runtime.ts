import type { AppConfig } from "./config.js";
import { AccountManager } from "./accounts/manager.js";
import { GmailRestBackend } from "./backend/gmailRest.js";
import { GoogleOAuth } from "./oauth/google.js";
import { TokenVault } from "./vault/store.js";

export function createRuntime(config: AppConfig): AccountManager {
  const vault = new TokenVault(config);
  const oauth = new GoogleOAuth(config);
  const backend = new GmailRestBackend();
  return new AccountManager(config, vault, oauth, backend);
}
