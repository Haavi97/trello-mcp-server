#!/usr/bin/env node

/**
 * Trello MCP Server — stdio transport
 *
 * Use this entry point for local MCP clients like Claude Desktop
 * or Claude Code that launch the server as a subprocess.
 *
 * Environment variables required:
 *   TRELLO_API_KEY  — your Trello Power-Up API key
 *   TRELLO_TOKEN    — your personal Trello API token
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTrelloTools } from "./tools.js";

const server = new McpServer({
  name: "trello-mcp-server",
  version: "1.0.0",
});

registerTrelloTools(server);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Trello MCP server running on stdio");
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
