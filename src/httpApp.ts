import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AccountManager } from "./accounts/manager.js";
import { isGoogleConfigured } from "./config.js";
import { PendingSendStore } from "./confirm/pendingSends.js";
import { log } from "./logging.js";
import { createMcpServer } from "./server.js";

export function createHttpApp(
  manager: AccountManager,
  pendingSends: PendingSendStore = new PendingSendStore(),
): express.Express {
  const app = express();
  app.use(express.json({ limit: "4mb" }));

  app.get("/health", (_req, res) => {
    res.json({
      ok: true,
      name: "multi-gmail-mcp",
      softAccountCap: manager.vault.softAccountCap,
      googleConfigured: isGoogleConfigured(manager.config),
    });
  });

  app.get("/oauth/callback", async (req, res) => {
    const error = typeof req.query.error === "string" ? req.query.error : undefined;
    if (error) {
      res.status(400).send(`OAuth error: ${error}`);
      return;
    }
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;
    if (!code || !state) {
      res.status(400).send("Missing code or state");
      return;
    }
    try {
      const account = await manager.completeOAuth(state, code);
      res
        .status(200)
        .type("html")
        .send(
          `<!doctype html><html><body style="font-family:system-ui;padding:2rem">
            <h1>Connected</h1>
            <p>Gmail account <strong>${escapeHtml(account.email)}</strong> is stored in the encrypted vault.</p>
            <p>You can close this tab and return to Cursor.</p>
          </body></html>`,
        );
    } catch (err) {
      log.error("OAuth callback failed", { error: String(err) });
      res.status(500).send(`OAuth failed: ${String(err)}`);
    }
  });

  // Stateless Streamable HTTP — one transport per POST (cloud-friendly).
  // Pending confirm-send tokens live on this shared store so they survive
  // across requests even though each POST gets a fresh MCP server.
  app.post("/mcp", async (req, res) => {
    const { server } = createMcpServer(manager, pendingSends);
    try {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
    } catch (err) {
      log.error("MCP HTTP error", { error: String(err) });
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Method not allowed. Use POST for Streamable HTTP (stateless JSON mode).",
      },
      id: null,
    });
  });

  app.delete("/mcp", (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed in stateless mode." },
      id: null,
    });
  });

  return app;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
