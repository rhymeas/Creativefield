#!/usr/bin/env node
/**
 * CreativeField stdio MCP server (JSON-RPC 2.0, zero external dependencies).
 * Talks to the running CreativeField team API (default http://127.0.0.1:8787)
 * across workspaces, projects, Canvas boards, assets, workers and runs.
 */
import crypto from "node:crypto";

const BASE_URL = (process.env.CREATIVEFIELD_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
const TIMEOUT_MS = 30_000;
let cookieHeader = process.env.CREATIVEFIELD_COOKIE || "";

function captureCookies(headers) {
  const getSetCookie = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
  const raw = getSetCookie.length ? getSetCookie : headers.get("set-cookie") ? [headers.get("set-cookie")] : [];
  if (!raw.length) return;
  const pairs = new Map();
  for (const existing of cookieHeader.split(/;\s*/).filter(Boolean)) {
    const eq = existing.indexOf("=");
    if (eq > 0) pairs.set(existing.slice(0, eq), existing.slice(eq + 1));
  }
  for (const header of raw) {
    const first = String(header).split(";")[0].trim();
    const eq = first.indexOf("=");
    if (eq > 0) pairs.set(first.slice(0, eq), first.slice(eq + 1));
  }
  cookieHeader = [...pairs.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function ensureSession() {
  if (cookieHeader) return;
  const res = await fetch(`${BASE_URL}/api/v1/auth/me`, {
    method: "GET",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  captureCookies(res.headers);
}

async function api(path, { method = "GET", body } = {}) {
  await ensureSession();
  const headers = { Accept: "application/json" };
  if (cookieHeader) headers.Cookie = cookieHeader;
  if (method !== "GET" && method !== "HEAD") headers.Origin = BASE_URL;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  captureCookies(res.headers);
  if (res.status === 401 && !process.env.CREATIVEFIELD_COOKIE) {
    cookieHeader = "";
    await ensureSession();
    if (cookieHeader) headers.Cookie = cookieHeader;
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    captureCookies(res.headers);
  }
  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  if (!res.ok) {
    throw new Error(parsed?.error || parsed?.message || `HTTP ${res.status} on ${method} ${path}`);
  }
  return parsed;
}

function nextFreeSpot(items, w = 248, h = 300) {
  const boxes = (items || []).filter(i => i.kind !== "section");
  if (!boxes.length) return { x: 80, y: 80 };
  const maxX = Math.max(...boxes.map(i => i.x + i.w));
  const minY = Math.min(...boxes.map(i => i.y));
  return { x: Math.round(maxX + 48), y: Math.round(minY) };
}

export const TOOLS = [
  {
    name: "list_workspaces",
    description: "List accessible CreativeField workspaces and their projects.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_boards",
    description: "List Canvas boards in a workspace (optionally filtered by projectId or query).",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        projectId: { type: "string" },
        q: { type: "string" },
      },
      required: ["workspaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "get_board",
    description: "Read a Canvas board document and its optimistic-locking revision.",
    inputSchema: {
      type: "object",
      properties: { workspaceId: { type: "string" }, boardId: { type: "string" } },
      required: ["workspaceId", "boardId"],
      additionalProperties: false,
    },
  },
  {
    name: "create_board",
    description: "Create a new empty Canvas board in a workspace project.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        projectId: { type: "string" },
        title: { type: "string" },
      },
      required: ["workspaceId", "projectId", "title"],
      additionalProperties: false,
    },
  },
  {
    name: "add_block",
    description: "Add a block (create, modify, animate, make3d, etc.) to a Canvas board, optionally wired to input item IDs.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        boardId: { type: "string" },
        block: { type: "string" },
        prompt: { type: "string" },
        inputIds: { type: "array", items: { type: "string" } },
        params: { type: "object" },
      },
      required: ["workspaceId", "boardId", "block"],
      additionalProperties: false,
    },
  },
  {
    name: "run_capability",
    description: "Submit a workflow run via CreativeField /api/v1/workspaces/:ws/runs (shared engine across Studio, Chat and Canvas).",
    inputSchema: {
      type: "object",
      properties: {
        workspaceId: { type: "string" },
        projectId: { type: "string" },
        workerId: { type: "string" },
        capabilityId: { type: "string" },
        version: { type: "string" },
        routeId: { type: "string" },
        audioPolicy: { type: "string", enum: ["preserve", "replace", "mix", "mute"] },
        inputs: { type: "object" },
        controls: { type: "object" },
        threadId: { type: "string" },
      },
      required: ["workspaceId", "projectId", "workerId", "capabilityId"],
      additionalProperties: false,
    },
  },
  {
    name: "get_run",
    description: "Get the current state, outputs and live develop progress of a run.",
    inputSchema: {
      type: "object",
      properties: { workspaceId: { type: "string" }, runId: { type: "string" } },
      required: ["workspaceId", "runId"],
      additionalProperties: false,
    },
  },
  {
    name: "cancel_run",
    description: "Cancel a queued or running job safely on its worker.",
    inputSchema: {
      type: "object",
      properties: { workspaceId: { type: "string" }, runId: { type: "string" } },
      required: ["workspaceId", "runId"],
      additionalProperties: false,
    },
  },
  {
    name: "list_assets",
    description: "List assets stored in a workspace (optionally filtered by projectId).",
    inputSchema: {
      type: "object",
      properties: { workspaceId: { type: "string" }, projectId: { type: "string" } },
      required: ["workspaceId"],
      additionalProperties: false,
    },
  },
  {
    name: "list_ready_models",
    description: "List connected workers and available capability manifests in a workspace.",
    inputSchema: {
      type: "object",
      properties: { workspaceId: { type: "string" } },
      required: ["workspaceId"],
      additionalProperties: false,
    },
  },
];

async function callTool(name, args = {}) {
  switch (name) {
    case "list_workspaces": {
      const workspaces = await api("/api/v1/workspaces");
      const withProjects = await Promise.all(
        (workspaces || []).map(async ws => ({
          ...ws,
          projects: await api(`/api/v1/workspaces/${encodeURIComponent(ws.id)}/projects`),
        })),
      );
      return withProjects;
    }
    case "list_boards": {
      const qs = new URLSearchParams({ kind: "board" });
      if (args.projectId) qs.set("projectId", String(args.projectId));
      if (args.q) qs.set("q", String(args.q));
      return api(`/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/threads?${qs.toString()}`);
    }
    case "get_board":
      return api(
        `/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/threads/${encodeURIComponent(args.boardId)}/board`,
      );
    case "create_board":
      return api(`/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/threads`, {
        method: "POST",
        body: { projectId: args.projectId, title: args.title, kind: "board" },
      });
    case "add_block": {
      const path = `/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/threads/${encodeURIComponent(args.boardId)}/board`;
      const current = await api(path);
      const doc = current.document ?? { version: 1, items: [], edges: [] };
      const items = Array.isArray(doc.items) ? [...doc.items] : [];
      const edges = Array.isArray(doc.edges) ? [...doc.edges] : [];
      const blockId = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const pos = nextFreeSpot(items);
      const block = {
        id: blockId,
        kind: "block",
        block: args.block,
        prompt: String(args.prompt ?? ""),
        params: args.params && typeof args.params === "object" ? args.params : {},
        runs: [],
        x: pos.x,
        y: pos.y,
        w: 248,
        h: 300,
      };
      items.push(block);
      for (const fromId of Array.isArray(args.inputIds) ? args.inputIds.slice(0, 4) : []) {
        if (items.some(i => i.id === fromId)) {
          edges.push({
            id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
            from: fromId,
            to: blockId,
          });
        }
      }
      const nextDoc = { ...doc, version: 1, items, edges };
      const saved = await api(path, {
        method: "PUT",
        body: { revision: current.revision, document: nextDoc },
      });
      return { blockId, revision: saved.revision, document: nextDoc };
    }
    case "run_capability":
      return api(`/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/runs`, {
        method: "POST",
        body: {
          projectId: args.projectId,
          workerId: args.workerId,
          capabilityId: args.capabilityId,
          version: args.version || "0.1.0",
          routeId: args.routeId || "local",
          audioPolicy: args.audioPolicy || "mute",
          idempotencyKey: crypto.randomUUID(),
          inputs: args.inputs || {},
          controls: args.controls || {},
          ...(args.threadId ? { threadId: args.threadId } : {}),
        },
      });
    case "get_run": {
      const ws = encodeURIComponent(args.workspaceId);
      const id = encodeURIComponent(args.runId);
      const [run, develop] = await Promise.all([
        api(`/api/v1/workspaces/${ws}/runs/${id}`),
        api(`/api/v1/workspaces/${ws}/runs/${id}/develop`).catch(() => null),
      ]);
      return { ...run, develop };
    }
    case "cancel_run":
      return api(
        `/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/runs/${encodeURIComponent(args.runId)}/cancel`,
        { method: "POST", body: {} },
      );
    case "list_assets": {
      const qs = args.projectId ? `?projectId=${encodeURIComponent(String(args.projectId))}` : "";
      return api(`/api/v1/workspaces/${encodeURIComponent(args.workspaceId)}/assets${qs}`);
    }
    case "list_ready_models": {
      const ws = encodeURIComponent(args.workspaceId);
      const [workers, catalogue] = await Promise.all([
        api(`/api/v1/workspaces/${ws}/workers`),
        api(`/api/v1/workspaces/${ws}/catalogue`),
      ]);
      return { workers, catalogue };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

let framedOutput = false;
function send(msg) {
  const json = JSON.stringify(msg);
  if (framedOutput) {
    const bytes = Buffer.byteLength(json, "utf8");
    process.stdout.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== "object" || !("method" in msg)) return;
  const id = msg.id;
  try {
    if (msg.method === "initialize") {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: msg.params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "creativefield-mcp", version: "0.1.0" },
        },
      });
      return;
    }
    if (msg.method === "notifications/initialized" || msg.method === "ping") {
      if (id !== undefined) send({ jsonrpc: "2.0", id, result: {} });
      return;
    }
    if (msg.method === "tools/list") {
      send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
      return;
    }
    if (msg.method === "tools/call") {
      const { name, arguments: args } = msg.params || {};
      const data = await callTool(name, args);
      send({
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] },
      });
      return;
    }
    if (id !== undefined) {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${msg.method}` } });
    }
  } catch (err) {
    if (id !== undefined) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      });
    }
  }
}

let buffer = Buffer.alloc(0);
process.stdin.on("data", chunk => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length > 0) {
    const asStr = buffer.toString("utf8");
    if (/^Content-Length:/i.test(asStr)) {
      framedOutput = true;
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd === -1) break;
      const header = buffer.subarray(0, headerEnd).toString("utf8");
      const m = /Content-Length:\s*(\d+)/i.exec(header);
      if (!m) {
        buffer = buffer.subarray(headerEnd + 4);
        continue;
      }
      const len = Number(m[1]);
      const bodyStart = headerEnd + 4;
      if (buffer.length < bodyStart + len) break;
      const payload = buffer.subarray(bodyStart, bodyStart + len).toString("utf8");
      buffer = buffer.subarray(bodyStart + len);
      try {
        void handleMessage(JSON.parse(payload));
      } catch {
        // ignore invalid JSON
      }
    } else {
      const nl = buffer.indexOf("\n");
      if (nl === -1) break;
      const line = buffer.subarray(0, nl).toString("utf8").trim();
      buffer = buffer.subarray(nl + 1);
      if (!line) continue;
      try {
        void handleMessage(JSON.parse(line));
      } catch {
        // ignore invalid JSON line
      }
    }
  }
});
