import type { Kitchen, StaffRole, WsChannel } from "../../core/src/index.ts";

/** Minimal socket surface shared between Cloudflare WebSockets and test fakes. */
export interface SocketPeer {
  send(message: string): void;
  close(code?: number, reason?: string): void;
}

/**
 * Storage of connected WebSockets and their tags. Production wraps Cloudflare's
 * Hibernation API (`ctx.acceptWebSocket`, `ctx.getWebSockets`, `ctx.getTags`);
 * tests use `MemorySocketRegistry`.
 */
export interface SocketRegistry {
  accept(socket: SocketPeer, tags: readonly string[]): void;
  getSockets(tag?: string): readonly SocketPeer[];
  getTags(socket: SocketPeer): readonly string[];
  remove(socket: SocketPeer): void;
}

export interface SocketMeta {
  readonly channel: WsChannel;
  readonly deviceId: string | null;
  readonly role: StaffRole | null;
  readonly kitchen: Kitchen | null;
  readonly sessionHash: string | null;
}

export function encodeSocketTags(meta: SocketMeta): string[] {
  const tags: string[] = [`channel:${meta.channel}`];
  if (meta.deviceId !== null) {
    tags.push(`device:${meta.deviceId}`);
  }
  if (meta.role !== null) {
    tags.push(`role:${meta.role}`);
  }
  if (meta.kitchen !== null) {
    tags.push(`kitchen:${meta.kitchen}`);
  }
  if (meta.sessionHash !== null) {
    tags.push(`session:${meta.sessionHash}`);
  }
  return tags;
}

export function decodeSocketTags(tags: readonly string[]): SocketMeta | null {
  let channel: WsChannel | null = null;
  let deviceId: string | null = null;
  let role: StaffRole | null = null;
  let kitchen: Kitchen | null = null;
  let sessionHash: string | null = null;

  for (const tag of tags) {
    if (tag.startsWith("channel:")) {
      const value = tag.slice("channel:".length);
      if (
        value === "board" ||
        value === "customer" ||
        value === "counter" ||
        value === "kitchen" ||
        value === "admin"
      ) {
        channel = value;
      }
    } else if (tag.startsWith("device:")) {
      deviceId = tag.slice("device:".length);
    } else if (tag.startsWith("role:")) {
      const value = tag.slice("role:".length);
      if (
        value === "counter" ||
        value === "kitchen_a" ||
        value === "kitchen_b" ||
        value === "admin"
      ) {
        role = value;
      }
    } else if (tag.startsWith("kitchen:")) {
      const value = tag.slice("kitchen:".length);
      if (value === "A" || value === "B") {
        kitchen = value;
      }
    } else if (tag.startsWith("session:")) {
      sessionHash = tag.slice("session:".length);
    }
  }

  if (channel === null) {
    return null;
  }
  return { channel, deviceId, role, kitchen, sessionHash };
}

/** In-memory registry used by Node tests. */
export class MemorySocketRegistry implements SocketRegistry {
  private readonly sockets = new Map<SocketPeer, readonly string[]>();

  accept(socket: SocketPeer, tags: readonly string[]): void {
    this.sockets.set(socket, [...tags]);
  }

  getSockets(tag?: string): readonly SocketPeer[] {
    if (tag === undefined) {
      return [...this.sockets.keys()];
    }
    const matched: SocketPeer[] = [];
    for (const [socket, tags] of this.sockets) {
      if (tags.includes(tag)) {
        matched.push(socket);
      }
    }
    return matched;
  }

  getTags(socket: SocketPeer): readonly string[] {
    return this.sockets.get(socket) ?? [];
  }

  remove(socket: SocketPeer): void {
    this.sockets.delete(socket);
  }
}
