import { Client as PgClient } from "pg";

import { readEnv } from "@/server/environment.ts";
import type { WsEvent } from "@/shared/webSocketEvents.ts";

import { closeLostClient } from "./closeLostClient.ts";
import Connections from "./Connections.ts";
import { BROADCAST_CHANNEL } from "./events.ts";

const HEARTBEAT_EVERY_TICKS = 6;
const HEARTBEAT_TIMEOUT_MS = 10_000;
const SUSPEND_CHECK_INTERVAL_MS = 5_000;
const SUSPEND_DRIFT_THRESHOLD_MS = 5_000;

/**
 * The process's Postgres listener on the broadcast channel, which pushes each event it relays to this process's sockets
 * (`Connections`). It reconnects when its connection drops or stops answering its heartbeat, backing off up to 30s.
 */
class BroadcastListener {
  private readonly channelHandlers = new Map<string, ((payload: string) => void)[]>();

  private readonly reconnectHandlers: (() => void)[] = [];

  private attempt = 0;

  private client: PgClient | null = null;

  private hasConnected = false;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private stopping = false;

  private clearHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private forceReconnect(client: PgClient, reason: string) {
    if (this.client !== client) return;
    console.warn(`[ws] ${reason} — forcing reconnect`);
    this.clearHeartbeat();
    this.client = null;
    closeLostClient(client);
    this.scheduleReconnect();
  }

  private scheduleReconnect() {
    if (this.stopping || this.reconnectTimer) return;
    const delay = Math.min(1000 * 2 ** this.attempt, 30_000);
    console.warn(`[ws] Listen client disconnected — reconnecting in ${delay}ms`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private startHeartbeat(client: PgClient) {
    this.clearHeartbeat();
    let lastTick = Date.now();
    let ticks = 0;
    this.heartbeatTimer = setInterval(async () => {
      const now = Date.now();
      const elapsed = now - lastTick;
      lastTick = now;
      // Fly's `auto_stop_machines = "suspend"` freezes the VM; on resume, wall-clock jumps forward while the old
      // LISTEN socket is dead. Reconnect immediately instead of waiting for the next DB heartbeat timeout.
      if (elapsed > SUSPEND_CHECK_INTERVAL_MS + SUSPEND_DRIFT_THRESHOLD_MS) {
        this.forceReconnect(client, `Clock jumped ${Math.round(elapsed / 1000)}s (VM resume)`);
        return;
      }
      ticks++;
      if (ticks % HEARTBEAT_EVERY_TICKS !== 0) return;

      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          client.query("SELECT 1"),
          new Promise((_, reject) => {
            timeoutHandle = setTimeout(() => reject(new Error("heartbeat timeout")), HEARTBEAT_TIMEOUT_MS);
          }),
        ]);
        if (timeoutHandle) clearTimeout(timeoutHandle);
      } catch (error) {
        if (timeoutHandle) clearTimeout(timeoutHandle);
        const detail = error instanceof Error ? error.message : String(error);
        this.forceReconnect(client, `Heartbeat failed (${detail})`);
      }
    }, SUSPEND_CHECK_INTERVAL_MS);
  }

  private async connect(): Promise<void> {
    if (this.stopping) return;

    // LISTEN/NOTIFY requires a direct connection. Neon's PgBouncer pooler doesn't
    // support session-level features. Prefer DIRECT_DATABASE_URL when set,
    // otherwise strip `-pooler` from DATABASE_URL as a fallback.
    const rawUrl = readEnv("DIRECT_DATABASE_URL") || readEnv("DATABASE_URL") || "";
    const connectionString = rawUrl.replace("-pooler", "");
    const client = new PgClient({ connectionString });
    client.on("error", (err) => {
      console.error("[ws] Listen client error:", err.message);
      this.scheduleReconnect();
    });
    client.on("end", () => {
      this.clearHeartbeat();
      this.scheduleReconnect();
    });
    client.on("notification", (msg) => {
      if (!msg.payload) return;
      if (msg.channel === BROADCAST_CHANNEL) {
        try {
          const { userId, event } = JSON.parse(msg.payload) as { event: WsEvent; userId: string };
          Connections.send(userId, event);
        } catch (error) {
          console.error("[ws] Failed to parse broadcast payload:", error);
        }
        return;
      }
      for (const handler of this.channelHandlers.get(msg.channel) ?? []) handler(msg.payload);
    });

    try {
      await client.connect();
      await client.query(`LISTEN ${BROADCAST_CHANNEL}`);
      for (const channel of this.channelHandlers.keys()) await client.query(`LISTEN ${channel}`);
      this.client = client;
      this.startHeartbeat(client);
      const wasReconnect = this.hasConnected;
      this.hasConnected = true;
      this.attempt = 0;
      if (wasReconnect) for (const handler of this.reconnectHandlers) handler();
      console.log(wasReconnect ? "[ws] Broadcast listener reconnected" : "[ws] Broadcast listener started");
    } catch (error) {
      console.error("[ws] Failed to connect listener:", error);
      this.attempt++;
      this.scheduleReconnect();
    }
  }

  /** Registers a handler for notifications on an additional Postgres LISTEN channel (must be a valid identifier). */
  onChannel(channel: string, handler: (payload: string) => void): void {
    const handlers = this.channelHandlers.get(channel) ?? [];
    handlers.push(handler);
    this.channelHandlers.set(channel, handlers);
  }

  /** Registers a handler invoked after the listener reconnects following a disconnect so caches can drop missed updates. */
  onReconnect(handler: () => void): void {
    this.reconnectHandlers.push(handler);
  }

  async start(): Promise<void> {
    this.stopping = false;
    this.hasConnected = false;
    this.attempt = 0;
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    this.clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.client) {
      await this.client.end();
      this.client = null;
    }
  }
}

export default new BroadcastListener();
