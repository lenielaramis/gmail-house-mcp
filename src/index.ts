#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createHttpApp } from "./httpApp.js";
import { log } from "./logging.js";
import { createRuntime } from "./runtime.js";
import { PendingSendStore } from "./confirm/pendingSends.js";
import { createMcpServer } from "./server.js";

type Mode = "stdio" | "http";

function resolveMode(argv: string[]): Mode {
  if (argv.includes("--http")) return "http";
  if (argv.includes("--stdio")) return "stdio";
  if (process.env.MCP_TRANSPORT === "http") return "http";
  return "stdio";
}

async function main(): Promise<void> {
  const mode = resolveMode(process.argv.slice(2));
  // Boot without Google credentials so /health and local setup still work.
  // Mail tools and OAuth connect fail clearly until those credentials exist.
  const config = loadConfig({ requireGoogle: false });
  const manager = createRuntime(config);
  const pendingSends = new PendingSendStore();

  // HTTP always starts: Streamable MCP in http mode; OAuth/health in both modes.
  const app = createHttpApp(manager, pendingSends);
  await new Promise<void>((resolve, reject) => {
    const server = app.listen(config.port, config.host, () => {
      log.info("HTTP listening", {
        mode,
        host: config.host,
        port: config.port,
        mcpPath: "/mcp",
        oauthCallback: config.oauthRedirectUri,
        publicBaseUrl: config.publicBaseUrl,
      });
      resolve();
    });
    server.on("error", reject);
  });

  if (mode === "stdio") {
    const { server } = createMcpServer(manager, pendingSends);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    log.info("MCP stdio transport connected (OAuth callback served over HTTP)");
  } else {
    log.info("MCP Streamable HTTP ready", {
      url: `${config.publicBaseUrl}/mcp`,
    });
  }
}

main().catch((err) => {
  log.error("Fatal", { error: String(err) });
  process.exit(1);
});
