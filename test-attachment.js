#!/usr/bin/env node
// Test fetching a Trello card attachment — mirrors exactly what the MCP server does.
// Usage: node test-attachment.js <cardId> <attachmentId>

import { readFileSync, writeFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join, extname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Parse .env
try {
  const env = readFileSync(join(__dirname, ".env"), "utf8");
  for (const line of env.split("\n")) {
    const match = line.match(/^([A-Z_]+)=(.+)$/);
    if (match) process.env[match[1]] = match[2].trim();
  }
} catch {
  console.error("No .env file found — using existing environment variables.");
}

const key = process.env.TRELLO_API_KEY;
const token = process.env.TRELLO_TOKEN;

if (!key || !token || key === "your_api_key_here") {
  console.error("ERROR: Set TRELLO_API_KEY and TRELLO_TOKEN in your .env file.");
  process.exit(1);
}

const [cardId, attachmentId] = process.argv.slice(2);
if (!cardId || !attachmentId) {
  console.error("Usage: node test-attachment.js <cardId> <attachmentId>");
  console.error("  Get these IDs by running: node test-attachment.js <cardId>");
  process.exit(1);
}

// Step 1 — fetch attachment metadata
console.log(`\n[1] Fetching attachment metadata...`);
const metaUrl = `https://api.trello.com/1/cards/${cardId}/attachments/${attachmentId}?key=${key}&token=${token}`;
const metaRes = await fetch(metaUrl);
const metaBody = await metaRes.text();

if (!metaRes.ok) {
  console.error(`FAILED (${metaRes.status}): ${metaBody}`);
  process.exit(1);
}

const attachment = JSON.parse(metaBody);
console.log(`  name:     ${attachment.name}`);
console.log(`  mimeType: ${attachment.mimeType}`);
console.log(`  bytes:    ${attachment.bytes}`);
console.log(`  url:      ${attachment.url}`);

if (!attachment.mimeType?.startsWith("image/")) {
  console.error(`\nNot an image (mimeType: ${attachment.mimeType}). Nothing to download.`);
  process.exit(1);
}

// Step 2 — download the image binary
// Trello attachment downloads require OAuth header auth, not query params.
console.log(`\n[2] Downloading image...`);
console.log(`  GET ${attachment.url}`);

const dlRes = await fetch(attachment.url, {
  headers: {
    Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"`,
  },
});
const dlBody = await dlRes.text();

if (!dlRes.ok) {
  console.error(`FAILED (${dlRes.status}): ${dlBody}`);
  console.error(`\nResponse headers:`);
  for (const [k, v] of dlRes.headers) console.error(`  ${k}: ${v}`);
  process.exit(1);
}

const contentType = dlRes.headers.get("content-type") ?? "unknown";
const buffer = Buffer.from(await (await fetch(attachment.url, {
  headers: {
    Authorization: `OAuth oauth_consumer_key="${key}", oauth_token="${token}"`,
  },
})).arrayBuffer());
const ext = extname(attachment.name) || ".bin";
const outFile = join(__dirname, `test-attachment-output${ext}`);
writeFileSync(outFile, buffer);

console.log(`  content-type: ${contentType}`);
console.log(`  size: ${buffer.length} bytes`);
console.log(`\nOK — saved to: ${outFile}`);
