# Multi-Gmail MCP

Model-agnostic **multi-account Gmail** MCP gateway. One Cursor (or other MCP host) session can list, search, read, draft, and **confirm-send** across many Gmail mailboxes with explicit `account` routing.

MVP ship surface: **Cursor** via **stdio** or **Streamable HTTP**. Tokens live in an **AES-GCM encrypted vault** (`VAULT_MASTER_KEY`). Claude / ChatGPT / Grok adapters are documented for later — see [`docs/HOST_ADAPTERS.md`](docs/HOST_ADAPTERS.md).

## Features

| Area | MVP |
| --- | --- |
| Transports | stdio + Streamable HTTP (`POST /mcp`) |
| Accounts | `list_accounts`, `connect_account`, `disconnect_account`, `set_default_account` |
| Mail | `search_messages`, `get_message`, `get_thread`, `create_draft`, `send_message` (confirm flow) |
| Labels | `list_labels`, `modify_labels` |
| Auth | Google OAuth multi-account **PKCE**, encrypted refresh-token vault |
| Soft cap | 25 accounts (configurable) |
| Backend | Gmail REST behind a `GmailBackend` interface (Google MCP / gwscli later) |

## Quick start (Cursor)

```bash
npm install
cp .env.example .env
# fill Google OAuth + VAULT_MASTER_KEY (openssl rand -base64 32)
npm run build
npm run dev:stdio   # or: node dist/index.js --stdio
```

Add to Cursor MCP config (see [`examples/mcp.json`](examples/mcp.json)):

```json
{
  "mcpServers": {
    "multi-gmail": {
      "command": "node",
      "args": ["/absolute/path/to/dist/index.js", "--stdio"],
      "env": {
        "GOOGLE_CLIENT_ID": "...",
        "GOOGLE_CLIENT_SECRET": "...",
        "OAUTH_REDIRECT_URI": "http://127.0.0.1:3000/oauth/callback",
        "PUBLIC_BASE_URL": "http://127.0.0.1:3000",
        "VAULT_MASTER_KEY": "...",
        "PORT": "3000"
      }
    }
  }
}
```

**Remote / cloud HTTP mode:**

```bash
node dist/index.js --http
# MCP:  POST $PUBLIC_BASE_URL/mcp
# OAuth callback: $OAUTH_REDIRECT_URI
```

Then in Cursor use `"url": "https://your-host/mcp"` (TLS + access control required for public hosts).

### Connect accounts

1. Call tool `connect_account` (optional `label`, `scope_pack`).
2. Open the returned `authorizationUrl` and sign into the Gmail account you want.
3. Google redirects to `/oauth/callback`; the refresh token is encrypted into the vault.
4. Repeat for additional mailboxes. Soft cap default: **25**.

## Google Cloud setup (no secrets in git)

1. Create a Google Cloud project (or reuse one).
2. Enable **Gmail API** (APIs & Services → Library).
3. Configure **OAuth consent screen** (External or Internal). While unverified, Google limits test users (~100).
4. Create an **OAuth client**:
   - Prefer **Web application** for cloud/remote MCP and multi-account refresh reliability.
   - Authorized redirect URI must exactly match `OAUTH_REDIRECT_URI` (local example: `http://127.0.0.1:3000/oauth/callback`).
   - For production HTTPS, add `https://<your-host>/oauth/callback`.
5. If Google shows an **AI-powered agent** / AI client flag for this OAuth client, enable it for agent use.
6. Copy **Client ID** and **Client secret** into `.env` — never commit them.
7. Scopes are requested incrementally via `scope_pack` on `connect_account` (`readonly` → `draft` → `modify` → `send`). Full `https://mail.google.com/` is refused.

Generate a vault key:

```bash
openssl rand -base64 32
```

## Environment

| Variable | Required | Description |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | for Gmail use | OAuth client ID. Server can start without it; connect and mail tools then fail clearly. |
| `GOOGLE_CLIENT_SECRET` | for Gmail use | OAuth client secret. Same as above. |
| `OAUTH_REDIRECT_URI` | yes* | Defaults to `$PUBLIC_BASE_URL/oauth/callback` |
| `PUBLIC_BASE_URL` | yes* | Defaults to `http://127.0.0.1:$PORT` |
| `VAULT_MASTER_KEY` | yes | Base64 32-byte AES key |
| `VAULT_PATH` | no | Encrypted vault file path |
| `PORT` / `HOST` | no | HTTP bind (default `3000` / `0.0.0.0`) |
| `SOFT_ACCOUNT_CAP` | no | Default `25` |

\*Required in practice for OAuth; defaults work for local stdio+callback. `/health` can start with only `VAULT_MASTER_KEY`. Connecting Gmail and using mail tools still needs a Google Cloud OAuth client.

## Security

See [`docs/SECURITY.md`](docs/SECURITY.md): least-privilege scopes, no token logs, confirm-before-send, prompt-injection guidance for untrusted email bodies.

## Development

```bash
npm run typecheck
npm test
npm run dev:http
```

## Architecture sketch

```text
Cursor / MCP host
    │  stdio or Streamable HTTP
    ▼
multi-gmail-mcp  →  encrypted vault + account router
                 →  GmailBackend (REST MVP)
                 →  mailbox A / B / … N
```

## License

MIT
