/** Event-driven live preview SSE hub (`GET /runs/:id/develop/stream`), coalescing bursty ComfyUI WebSocket updates
 *  to a bounded cadence (120 ms) while pushing the first frame immediately with zero polling round-trips. */
import { HttpError } from "./auth";

export type DevelopStreamClient = {
  workspaceId: string;
  authorize: () => Promise<unknown>;
  write: (chunk: string) => boolean;
  close: () => void;
};

type RunEntry = {
  clients: Set<DevelopStreamClient>;
  timer?: ReturnType<typeof setTimeout>;
  inFlight: boolean;
  dirty: boolean;
  closing: boolean;
  lastSentAt: number;
  lastPayload?: string;
};

export const DEVELOP_STREAM_THROTTLE_MS = 120;
export const DEVELOP_STREAM_KEEPALIVE_MS = 15_000;
export const DEVELOP_STREAM_MAX_GLOBAL = 64;
export const DEVELOP_STREAM_MAX_WORKSPACE = 8;

export class DevelopStreamHub {
  private readonly runs = new Map<string, RunEntry>();
  private heartbeat?: ReturnType<typeof setInterval>;

  constructor(
    private readonly read: (workspaceId: string, runId: string) => Promise<{ active: boolean; [key: string]: unknown } | null>,
    private readonly throttleMs = DEVELOP_STREAM_THROTTLE_MS,
  ) {}

  get subscriberCount(): number {
    let total = 0;
    for (const entry of this.runs.values()) total += entry.clients.size;
    return total;
  }

  subscribe(runId: string, client: DevelopStreamClient): () => void {
    if (this.subscriberCount >= DEVELOP_STREAM_MAX_GLOBAL) {
      throw new HttpError(429, "Too many open preview streams");
    }
    let workspaceCount = 0;
    for (const entry of this.runs.values()) {
      for (const existing of entry.clients) {
        if (existing.workspaceId === client.workspaceId) workspaceCount++;
      }
    }
    if (workspaceCount >= DEVELOP_STREAM_MAX_WORKSPACE) {
      throw new HttpError(429, "Too many open preview streams");
    }
    let entry = this.runs.get(runId);
    // One run belongs to one workspace: a client from another workspace never joins (or reads) this run's stream.
    if (entry && [...entry.clients].some((existing) => existing.workspaceId !== client.workspaceId)) {
      throw new HttpError(404, "Run not found");
    }
    if (!entry) {
      entry = { clients: new Set(), inFlight: false, dirty: false, closing: false, lastSentAt: 0 };
      this.runs.set(runId, entry);
      this.ensureHeartbeat();
    }
    entry.clients.add(client);
    // New subscriber always receives a fresh snapshot immediately even if another subscriber already received it.
    entry.lastPayload = undefined;
    this.schedule(runId, true);
    return () => this.unsubscribe(runId, client);
  }

  notify(runId: string): void {
    const entry = this.runs.get(runId);
    if (!entry?.clients.size) return;
    this.schedule(runId, false);
  }

  closeRun(runId: string): void {
    const entry = this.runs.get(runId);
    if (!entry) return;
    entry.closing = true;
    this.schedule(runId, true);
  }

  close(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = undefined;
    }
    for (const [runId, entry] of [...this.runs]) {
      if (entry.timer) clearTimeout(entry.timer);
      for (const client of [...entry.clients]) {
        entry.clients.delete(client);
        client.close();
      }
      this.runs.delete(runId);
    }
  }

  private unsubscribe(runId: string, client: DevelopStreamClient): void {
    const entry = this.runs.get(runId);
    if (!entry) return;
    entry.clients.delete(client);
    if (!entry.clients.size) {
      if (entry.timer) clearTimeout(entry.timer);
      this.runs.delete(runId);
      if (!this.runs.size && this.heartbeat) {
        clearInterval(this.heartbeat);
        this.heartbeat = undefined;
      }
    }
  }

  private ensureHeartbeat(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => {
      for (const [runId, entry] of [...this.runs]) {
        for (const client of [...entry.clients]) {
          if (!client.write(": keepalive\n\n")) {
            this.unsubscribe(runId, client);
            client.close();
          }
        }
      }
    }, DEVELOP_STREAM_KEEPALIVE_MS);
    this.heartbeat.unref?.();
  }

  private schedule(runId: string, immediate: boolean): void {
    const entry = this.runs.get(runId);
    if (!entry || !entry.clients.size) return;
    if (entry.inFlight) {
      entry.dirty = true;
      return;
    }
    const elapsed = Date.now() - entry.lastSentAt;
    if (immediate || elapsed >= this.throttleMs) {
      if (entry.timer) {
        clearTimeout(entry.timer);
        entry.timer = undefined;
      }
      void this.flush(runId, immediate);
      return;
    }
    if (!entry.timer) {
      entry.timer = setTimeout(() => {
        entry.timer = undefined;
        void this.flush(runId, false);
      }, Math.max(0, this.throttleMs - elapsed));
    }
  }

  private async flush(runId: string, force: boolean): Promise<void> {
    const entry = this.runs.get(runId);
    if (!entry || !entry.clients.size || entry.inFlight) return;
    entry.inFlight = true;
    entry.dirty = false;
    try {
      await Promise.all(
        [...entry.clients].map(async client => {
          try {
            await client.authorize();
          } catch {
            this.unsubscribe(runId, client);
            client.write("event: access-denied\ndata: {}\n\n");
            client.close();
          }
        }),
      );
      if (!entry.clients.size) return;
      const firstClient = entry.clients.values().next().value;
      if (!firstClient) return;
      const snapshot = await this.read(firstClient.workspaceId, runId);
      if (!entry.clients.size) return;
      if (!snapshot) {
        for (const client of [...entry.clients]) {
          this.unsubscribe(runId, client);
          client.close();
        }
        return;
      }
      const data = JSON.stringify(snapshot);
      if (force || data !== entry.lastPayload) {
        const frame = `event: develop\ndata: ${data}\n\n`;
        for (const client of [...entry.clients]) {
          if (!client.write(frame)) {
            this.unsubscribe(runId, client);
            client.close();
          }
        }
        entry.lastPayload = data;
      }
      entry.lastSentAt = Date.now();
      if (!snapshot.active || entry.closing) {
        for (const client of [...entry.clients]) {
          this.unsubscribe(runId, client);
          client.close();
        }
        return;
      }
    } catch {
      for (const client of [...entry.clients]) {
        this.unsubscribe(runId, client);
        client.write("event: unavailable\ndata: {}\n\n");
        client.close();
      }
    } finally {
      entry.inFlight = false;
      if (entry.dirty && entry.clients.size) {
        this.schedule(runId, entry.closing);
      }
    }
  }
}
