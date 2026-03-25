#!/usr/bin/env node
// Quick Trello API connection test — reads credentials from .env

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// Parse .env manually (no extra deps needed)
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

console.log(`Testing with key: ${key.slice(0, 6)}...`);

const url = `https://api.trello.com/1/members/me?key=${key}&token=${token}&fields=fullName,username`;
const res = await fetch(url);
const body = await res.json();

if (!res.ok) {
  console.error(`FAILED (${res.status}): ${body.message ?? JSON.stringify(body)}`);
  process.exit(1);
}

console.log(`OK — connected as: ${body.fullName} (@${body.username})`);
