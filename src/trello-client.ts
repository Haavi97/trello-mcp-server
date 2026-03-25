/**
 * Trello REST API client.
 *
 * Exports TrelloClient (class) for use with explicit credentials, and the
 * legacy free functions (trelloGet/Post/Put/Delete) for stdio mode which
 * reads TRELLO_API_KEY and TRELLO_TOKEN from environment variables.
 */

const TRELLO_BASE = "https://api.trello.com/1";

// ─── Credentials ────────────────────────────────────────────────────────────

export interface TrelloCredentials {
  key: string;
  token: string;
}

function getEnvCredentials(): TrelloCredentials {
  const key = process.env.TRELLO_API_KEY;
  const token = process.env.TRELLO_TOKEN;
  if (!key || !token) {
    throw new Error(
      "Missing TRELLO_API_KEY or TRELLO_TOKEN environment variables. " +
        "Get your key at https://trello.com/power-ups/admin and generate a token from the same page."
    );
  }
  return { key, token };
}

// ─── TrelloClient class ──────────────────────────────────────────────────────

export class TrelloClient {
  private readonly creds: TrelloCredentials;

  constructor(creds: TrelloCredentials) {
    this.creds = creds;
  }

  private authParams(extra?: Record<string, string>): URLSearchParams {
    const params = new URLSearchParams({
      key: this.creds.key,
      token: this.creds.token,
    });
    if (extra) {
      for (const [k, v] of Object.entries(extra)) params.set(k, v);
    }
    return params;
  }

  async get<T = unknown>(
    path: string,
    extra?: Record<string, string>
  ): Promise<T> {
    const url = `${TRELLO_BASE}${path}?${this.authParams(extra)}`;
    const res = await fetch(url);
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Trello GET ${path} failed (${res.status}): ${body}`);
    }
    return res.json() as Promise<T>;
  }

  async post<T = unknown>(
    path: string,
    data?: Record<string, string>
  ): Promise<T> {
    const url = `${TRELLO_BASE}${path}?${this.authParams(data)}`;
    const res = await fetch(url, { method: "POST" });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Trello POST ${path} failed (${res.status}): ${body}`);
    }
    return res.json() as Promise<T>;
  }

  async put<T = unknown>(
    path: string,
    data?: Record<string, string>
  ): Promise<T> {
    const url = `${TRELLO_BASE}${path}?${this.authParams(data)}`;
    const res = await fetch(url, { method: "PUT" });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Trello PUT ${path} failed (${res.status}): ${body}`);
    }
    return res.json() as Promise<T>;
  }

  async delete<T = unknown>(path: string): Promise<T> {
    const url = `${TRELLO_BASE}${path}?${this.authParams()}`;
    const res = await fetch(url, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Trello DELETE ${path} failed (${res.status}): ${body}`);
    }
    return res.json() as Promise<T>;
  }

  /**
   * Download an attachment binary (image or other file) from Trello.
   *
   * Trello-uploaded files require key+token in the URL query string.
   * Appending them to external URLs is harmless — they are simply ignored.
   *
   * Returns the raw buffer and the resolved MIME type from the response
   * Content-Type header.
   */
  async downloadAttachment(
    attachmentUrl: string
  ): Promise<{ data: Buffer; mimeType: string }> {
    // Attachment downloads require OAuth header auth — query params are ignored.
    const res = await fetch(attachmentUrl, {
      headers: {
        Authorization: `OAuth oauth_consumer_key="${this.creds.key}", oauth_token="${this.creds.token}"`,
      },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(
        `Attachment download failed (${res.status}): ${body}`
      );
    }

    const contentType =
      res.headers.get("content-type") ?? "application/octet-stream";
    const mimeType = contentType.split(";")[0].trim();

    const arrayBuffer = await res.arrayBuffer();
    const data = Buffer.from(arrayBuffer);
    return { data, mimeType };
  }
}

// ─── Legacy free functions (used by stdio path via index.ts) ─────────────────
// These construct a TrelloClient from env vars on every call so that stdio
// mode continues to work with zero changes to index.ts.

export async function trelloGet<T = unknown>(
  path: string,
  extra?: Record<string, string>
): Promise<T> {
  return new TrelloClient(getEnvCredentials()).get<T>(path, extra);
}

export async function trelloPost<T = unknown>(
  path: string,
  data?: Record<string, string>
): Promise<T> {
  return new TrelloClient(getEnvCredentials()).post<T>(path, data);
}

export async function trelloPut<T = unknown>(
  path: string,
  data?: Record<string, string>
): Promise<T> {
  return new TrelloClient(getEnvCredentials()).put<T>(path, data);
}

export async function trelloDelete<T = unknown>(path: string): Promise<T> {
  return new TrelloClient(getEnvCredentials()).delete<T>(path);
}
