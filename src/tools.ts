/**
 * Trello tool definitions.
 *
 * This module registers all Trello tools on a given McpServer instance.
 * It is transport-agnostic — used by both the stdio and HTTP entry points.
 *
 * Pass an explicit TrelloClient for HTTP / multi-user mode (credentials come
 * from the caller).  Omit it for stdio mode — the client will be constructed
 * from environment variables at invocation time.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { TrelloClient, TrelloCredentials } from "./trello-client.js";

// Maximum attachment size we are willing to base64-encode and send to the AI.
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

// ─── Helpers ───────────────────────────────────────────────────────────────

function textResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function envClient(): TrelloClient {
  const key = process.env.TRELLO_API_KEY;
  const token = process.env.TRELLO_TOKEN;
  if (!key || !token) {
    throw new Error(
      "Missing TRELLO_API_KEY or TRELLO_TOKEN environment variables. " +
        "Get your key at https://trello.com/power-ups/admin and generate a token from the same page."
    );
  }
  return new TrelloClient({ key, token } as TrelloCredentials);
}

// ─── Registration ──────────────────────────────────────────────────────────

export function registerTrelloTools(
  server: McpServer,
  client?: TrelloClient
): void {
  // Resolved lazily inside each handler: use the injected client (HTTP mode)
  // or construct one from env vars (stdio mode).
  const getClient = (): TrelloClient => client ?? envClient();

  // ── BOARDS ─────────────────────────────────────────────────────────────

  server.tool(
    "list_boards",
    "List all boards for the authenticated Trello user",
    {},
    async () => {
      const boards = await getClient().get("/members/me/boards", {
        fields: "name,url,closed,shortUrl,dateLastActivity",
      });
      return textResult(boards);
    }
  );

  server.tool(
    "get_board",
    "Get detailed information about a specific board",
    { boardId: z.string().describe("The Trello board ID") },
    async ({ boardId }) => {
      const board = await getClient().get(`/boards/${boardId}`, {
        fields: "name,desc,url,closed,shortUrl,dateLastActivity",
        lists: "open",
        list_fields: "name,pos",
      });
      return textResult(board);
    }
  );

  server.tool(
    "create_board",
    "Create a new Trello board",
    {
      name: z.string().describe("Board name"),
      desc: z.string().optional().describe("Board description"),
    },
    async ({ name, desc }) => {
      const data: Record<string, string> = { name };
      if (desc) data.desc = desc;
      const board = await getClient().post("/boards", data);
      return textResult(board);
    }
  );

  // ── LISTS ──────────────────────────────────────────────────────────────

  server.tool(
    "get_lists",
    "Get all open lists on a board",
    { boardId: z.string().describe("The board ID") },
    async ({ boardId }) => {
      const lists = await getClient().get(`/boards/${boardId}/lists`, {
        filter: "open",
        fields: "name,pos,closed",
      });
      return textResult(lists);
    }
  );

  server.tool(
    "create_list",
    "Create a new list on a board",
    {
      boardId: z.string().describe("The board ID"),
      name: z.string().describe("List name"),
      pos: z
        .enum(["top", "bottom"])
        .optional()
        .describe("Position: 'top' or 'bottom' (default: bottom)"),
    },
    async ({ boardId, name, pos }) => {
      const data: Record<string, string> = { name, idBoard: boardId };
      if (pos) data.pos = pos;
      const list = await getClient().post("/lists", data);
      return textResult(list);
    }
  );

  server.tool(
    "archive_list",
    "Archive (close) a list",
    { listId: z.string().describe("The list ID") },
    async ({ listId }) => {
      const list = await getClient().put(`/lists/${listId}`, {
        closed: "true",
      });
      return textResult(list);
    }
  );

  // ── CARDS ──────────────────────────────────────────────────────────────

  server.tool(
    "get_cards",
    "Get all open cards in a list",
    { listId: z.string().describe("The list ID") },
    async ({ listId }) => {
      const cards = await getClient().get(`/lists/${listId}/cards`, {
        fields:
          "name,desc,url,pos,due,dueComplete,idMembers,labels,shortUrl",
      });
      return textResult(cards);
    }
  );

  server.tool(
    "get_card",
    "Get detailed information about a specific card, including its attachments",
    { cardId: z.string().describe("The card ID") },
    async ({ cardId }) => {
      const card = await getClient().get(`/cards/${cardId}`, {
        fields:
          "name,desc,url,pos,due,dueComplete,idMembers,labels,shortUrl,idList,idBoard,dateLastActivity",
        checklists: "all",
        checklist_fields: "name",
        members: "true",
        member_fields: "fullName,username",
        attachments: "true",
        attachment_fields: "id,name,url,mimeType,bytes,isUpload,date,pos",
      });
      return textResult(card);
    }
  );

  server.tool(
    "get_card_attachment",
    "Download an attachment from a card and return it as an image so the AI can visually inspect it. " +
      "Use get_card first to see the list of attachments and obtain an attachment ID.",
    {
      cardId: z.string().describe("The card ID"),
      attachmentId: z
        .string()
        .describe(
          "The attachment ID (from the attachments array returned by get_card)"
        ),
    },
    async ({ cardId, attachmentId }) => {
      // Fetch the single attachment record to get its canonical URL and MIME type.
      const attachment = await getClient().get<{
        id: string;
        name: string;
        url: string;
        mimeType: string;
        isUpload: boolean;
        bytes: number;
      }>(`/cards/${cardId}/attachments/${attachmentId}`);

      const mimeType = attachment.mimeType || "application/octet-stream";

      // Only download image types — avoid sending large binaries (PDFs, ZIPs, etc.) to the AI.
      if (!mimeType.startsWith("image/")) {
        return textResult({
          id: attachment.id,
          name: attachment.name,
          mimeType,
          bytes: attachment.bytes,
          url: attachment.url,
          note: "This attachment is not an image. Download skipped — use the URL directly.",
        });
      }

      // Guard against very large images to keep the response payload reasonable.
      if (attachment.bytes > MAX_IMAGE_BYTES) {
        return textResult({
          id: attachment.id,
          name: attachment.name,
          mimeType,
          bytes: attachment.bytes,
          url: attachment.url,
          note: `Image is too large to inline (${attachment.bytes} bytes, limit ${MAX_IMAGE_BYTES}). Use the URL directly.`,
        });
      }

      const { data, mimeType: resolvedMime } =
        await getClient().downloadAttachment(attachment.url);

      return {
        content: [
          {
            type: "image" as const,
            data: data.toString("base64"),
            mimeType: resolvedMime,
          },
        ],
      };
    }
  );

  server.tool(
    "create_card",
    "Create a new card in a list",
    {
      listId: z.string().describe("The list ID to add the card to"),
      name: z.string().describe("Card name/title"),
      desc: z
        .string()
        .optional()
        .describe("Card description (supports Markdown)"),
      pos: z
        .enum(["top", "bottom"])
        .optional()
        .describe("Position in the list"),
      due: z.string().optional().describe("Due date (ISO 8601 format)"),
      idLabels: z
        .string()
        .optional()
        .describe("Comma-separated label IDs to attach"),
      idMembers: z
        .string()
        .optional()
        .describe("Comma-separated member IDs to assign"),
    },
    async ({ listId, name, desc, pos, due, idLabels, idMembers }) => {
      const data: Record<string, string> = { idList: listId, name };
      if (desc) data.desc = desc;
      if (pos) data.pos = pos;
      if (due) data.due = due;
      if (idLabels) data.idLabels = idLabels;
      if (idMembers) data.idMembers = idMembers;
      const card = await getClient().post("/cards", data);
      return textResult(card);
    }
  );

  server.tool(
    "update_card",
    "Update an existing card's properties",
    {
      cardId: z.string().describe("The card ID"),
      name: z.string().optional().describe("New card name"),
      desc: z.string().optional().describe("New description"),
      due: z
        .string()
        .optional()
        .describe("New due date (ISO 8601) or empty to clear"),
      dueComplete: z
        .boolean()
        .optional()
        .describe("Whether the due date is complete"),
      idList: z.string().optional().describe("Move to a different list by ID"),
      pos: z
        .enum(["top", "bottom"])
        .optional()
        .describe("New position in the list"),
      closed: z
        .boolean()
        .optional()
        .describe("Archive (true) or unarchive (false)"),
    },
    async ({ cardId, name, desc, due, dueComplete, idList, pos, closed }) => {
      const data: Record<string, string> = {};
      if (name !== undefined) data.name = name;
      if (desc !== undefined) data.desc = desc;
      if (due !== undefined) data.due = due;
      if (dueComplete !== undefined) data.dueComplete = String(dueComplete);
      if (idList !== undefined) data.idList = idList;
      if (pos !== undefined) data.pos = pos;
      if (closed !== undefined) data.closed = String(closed);
      const card = await getClient().put(`/cards/${cardId}`, data);
      return textResult(card);
    }
  );

  server.tool(
    "move_card",
    "Move a card to a different list (convenience wrapper)",
    {
      cardId: z.string().describe("The card ID to move"),
      listId: z.string().describe("The destination list ID"),
      pos: z
        .enum(["top", "bottom"])
        .optional()
        .describe("Position in the destination list"),
    },
    async ({ cardId, listId, pos }) => {
      const data: Record<string, string> = { idList: listId };
      if (pos) data.pos = pos;
      const card = await getClient().put(`/cards/${cardId}`, data);
      return textResult(card);
    }
  );

  server.tool(
    "archive_card",
    "Archive a card",
    { cardId: z.string().describe("The card ID") },
    async ({ cardId }) => {
      const card = await getClient().put(`/cards/${cardId}`, {
        closed: "true",
      });
      return textResult(card);
    }
  );

  server.tool(
    "delete_card",
    "Permanently delete a card (cannot be undone)",
    { cardId: z.string().describe("The card ID") },
    async ({ cardId }) => {
      await getClient().delete(`/cards/${cardId}`);
      return textResult({ success: true, deleted: cardId });
    }
  );

  // ── COMMENTS ───────────────────────────────────────────────────────────

  server.tool(
    "add_comment",
    "Add a comment to a card",
    {
      cardId: z.string().describe("The card ID"),
      text: z.string().describe("Comment text"),
    },
    async ({ cardId, text }) => {
      const comment = await getClient().post(
        `/cards/${cardId}/actions/comments`,
        { text }
      );
      return textResult(comment);
    }
  );

  // ── LABELS ─────────────────────────────────────────────────────────────

  server.tool(
    "get_labels",
    "Get all labels defined on a board",
    { boardId: z.string().describe("The board ID") },
    async ({ boardId }) => {
      const labels = await getClient().get(`/boards/${boardId}/labels`);
      return textResult(labels);
    }
  );

  server.tool(
    "create_label",
    "Create a new label on a board",
    {
      boardId: z.string().describe("The board ID"),
      name: z.string().describe("Label name"),
      color: z
        .enum([
          "yellow",
          "purple",
          "blue",
          "red",
          "green",
          "orange",
          "black",
          "sky",
          "pink",
          "lime",
        ])
        .describe("Label color"),
    },
    async ({ boardId, name, color }) => {
      const label = await getClient().post("/labels", {
        idBoard: boardId,
        name,
        color,
      });
      return textResult(label);
    }
  );

  // ── CHECKLISTS ─────────────────────────────────────────────────────────

  server.tool(
    "add_checklist",
    "Add a checklist to a card",
    {
      cardId: z.string().describe("The card ID"),
      name: z.string().describe("Checklist name"),
    },
    async ({ cardId, name }) => {
      const checklist = await getClient().post("/checklists", {
        idCard: cardId,
        name,
      });
      return textResult(checklist);
    }
  );

  server.tool(
    "add_checklist_item",
    "Add an item to a checklist",
    {
      checklistId: z.string().describe("The checklist ID"),
      name: z.string().describe("Item text"),
      checked: z
        .boolean()
        .optional()
        .describe("Whether the item is checked (default: false)"),
    },
    async ({ checklistId, name, checked }) => {
      const data: Record<string, string> = { name };
      if (checked !== undefined) data.checked = String(checked);
      const item = await getClient().post(
        `/checklists/${checklistId}/checkItems`,
        data
      );
      return textResult(item);
    }
  );

  // ── MEMBERS ────────────────────────────────────────────────────────────

  server.tool(
    "get_board_members",
    "Get all members of a board",
    { boardId: z.string().describe("The board ID") },
    async ({ boardId }) => {
      const members = await getClient().get(`/boards/${boardId}/members`, {
        fields: "fullName,username",
      });
      return textResult(members);
    }
  );

  // ── SEARCH ─────────────────────────────────────────────────────────────

  server.tool(
    "search",
    "Search across all Trello boards, cards, and members",
    {
      query: z.string().describe("Search query text"),
      modelTypes: z
        .string()
        .optional()
        .describe(
          "Comma-separated types to search: actions,boards,cards,members,organizations (default: all)"
        ),
      boardId: z
        .string()
        .optional()
        .describe("Limit search to a specific board ID"),
    },
    async ({ query, modelTypes, boardId }) => {
      const extra: Record<string, string> = { query };
      if (modelTypes) extra.modelTypes = modelTypes;
      if (boardId) extra.idBoards = boardId;
      const results = await getClient().get("/search", extra);
      return textResult(results);
    }
  );
}
