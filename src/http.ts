#!/usr/bin/env node

/**
 * Trello MCP Server — Streamable HTTP transport
 *
 * Use this entry point when deploying as a remote MCP server.
 * Clients (Claude.ai, Claude Code, Cursor, etc.) connect via HTTP.
 *
 * Credentials can be supplied in two ways (checked in this order):
 *   1. Per-request HTTP headers — X-Trello-Key and X-Trello-Token
 *      Each connecting user provides their own Trello credentials.
 *      This is the recommended approach for public / multi-user deployments.
 *
 *   2. Environment variables — TRELLO_API_KEY and TRELLO_TOKEN
 *      Falls back to env vars when headers are absent.
 *      Use this for single-tenant (private) deployments.
 *
 * Other environment variables:
 *   PORT — HTTP port (default: 3000)
 */

import express, { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { TrelloClient, TrelloCredentials } from "./trello-client.js";
import { registerTrelloTools } from "./tools.js";

const PORT = parseInt(process.env.PORT || "3000", 10);

/**
 * Resolve Trello credentials for a request.
 *
 * Priority:
 *   1. X-Trello-Key + X-Trello-Token request headers (per-user / multi-tenant)
 *   2. TRELLO_API_KEY + TRELLO_TOKEN env vars (single-tenant fallback)
 *
 * Returns undefined if neither source provides both values.
 */
function resolveCredentials(req: Request): TrelloCredentials | undefined {
  const headerKey = req.headers["x-trello-key"] as string | undefined;
  const headerToken = req.headers["x-trello-token"] as string | undefined;
  if (headerKey && headerToken) {
    return { key: headerKey, token: headerToken };
  }

  const envKey = process.env.TRELLO_API_KEY;
  const envToken = process.env.TRELLO_TOKEN;
  if (envKey && envToken) {
    return { key: envKey, token: envToken };
  }

  return undefined;
}

/**
 * Create a fresh McpServer instance with all Trello tools registered.
 * Each request gets its own server instance (stateless mode).
 */
function createServer(client: TrelloClient): McpServer {
  const server = new McpServer(
    { name: "trello-mcp-server", version: "1.0.0" },
    { capabilities: { tools: {} } }
  );
  registerTrelloTools(server, client);
  return server;
}

const app = express();
app.use(express.json());

// ─── Health check ──────────────────────────────────────────────────────────

app.get("/health", (_req, res) => {
  res.json({ status: "ok", server: "trello-mcp-server", version: "1.0.0" });
});

// ─── MCP Streamable HTTP endpoint ──────────────────────────────────────────

app.post("/mcp", async (req: Request, res: Response) => {
  const creds = resolveCredentials(req);

  if (!creds) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message:
          "Missing Trello credentials. " +
          "Provide X-Trello-Key and X-Trello-Token request headers, " +
          "or set TRELLO_API_KEY and TRELLO_TOKEN environment variables on the server.",
      },
      id: null,
    });
    return;
  }

  const client = new TrelloClient(creds);
  const server = createServer(client);

  try {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, // stateless — no session management
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request error:", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

// Reject GET and DELETE on the MCP endpoint (not supported in stateless mode)
app.get("/mcp", (_req: Request, res: Response) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed. Use POST." },
    id: null,
  });
});

app.delete("/mcp", (_req: Request, res: Response) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed." },
    id: null,
  });
});

// ─── Start ─────────────────────────────────────────────────────────────────

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Trello MCP server (Streamable HTTP) listening on port ${PORT}`);
  console.log(`  MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log(`  Health check: http://localhost:${PORT}/health`);
  console.log(
    process.env.TRELLO_API_KEY
      ? "  Auth: using TRELLO_API_KEY / TRELLO_TOKEN env vars (single-tenant mode)"
      : "  Auth: expecting X-Trello-Key / X-Trello-Token headers per request (multi-tenant mode)"
  );
});

process.on("SIGINT", () => {
  console.log("Shutting down…");
  process.exit(0);
});
