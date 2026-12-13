# Host adapters (post-Cursor MVP)

The core product is this MCP server. Claude, ChatGPT, and Grok should reuse the same remote URL and OAuth redirect registration — not forks of business logic.

These adapters are **documented only** for MVP. Implement after the Cursor path is stable.

## Claude

- Add a **custom remote MCP** connector pointing at `https://<your-host>/mcp` (HTTPS :443).
- Register Claude’s OAuth callback (e.g. `https://claude.ai/api/mcp/auth_callback`) on the Google Web client **or** keep Google OAuth on this gateway’s `/oauth/callback` (recommended for multi-account vault ownership).
- Localhost-only servers are not reachable from Claude.ai — use the cloud remote MCP deployment.

## ChatGPT (Business / Enterprise / Edu)

- Prefer **custom MCP plugins** over legacy GPT Actions.
- Point the plugin at the same Streamable HTTP endpoint.
- Confirm tenant policy allows custom MCP and outbound calls to your host.

## Grok / xAI

- API: remote MCP `server_url` + label.
- CLI: `grok mcp add --transport http <url>`.
- Same multi-account vault and tools as Cursor.

## Muse

- Muse primarily **publishes** MCP for agents; there is no clear “add Gmail connector” host path yet. Revisit when Muse exposes custom MCP client hooks.

## Packaging checklist per host

1. Public HTTPS MCP URL (`/mcp`).
2. Google Cloud OAuth Web client redirect URIs for this gateway.
3. `VAULT_MASTER_KEY` managed via KMS/secrets manager (not in git).
4. Soft account cap + rate budgets documented for operators.
