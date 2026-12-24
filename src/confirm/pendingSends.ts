import { randomBytes } from "node:crypto";
import type { SendMessageInput } from "../backend/types.js";

export type PendingSend = {
  token: string;
  accountId: string;
  accountEmail: string;
  input: SendMessageInput;
  createdAt: number;
  summary: string;
};

export class PendingSendStore {
  private readonly items = new Map<string, PendingSend>();
  private readonly ttlMs: number;

  constructor(ttlMs = 10 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  create(accountId: string, accountEmail: string, input: SendMessageInput): PendingSend {
    this.gc();
    const token = randomBytes(18).toString("base64url");
    const summary = [
      `From: ${accountEmail}`,
      `To: ${input.to.join(", ")}`,
      input.cc?.length ? `Cc: ${input.cc.join(", ")}` : null,
      `Subject: ${input.subject}`,
      `Body preview: ${input.bodyText.slice(0, 280)}${input.bodyText.length > 280 ? "…" : ""}`,
    ]
      .filter(Boolean)
      .join("\n");
    const pending: PendingSend = {
      token,
      accountId,
      accountEmail,
      input,
      createdAt: Date.now(),
      summary,
    };
    this.items.set(token, pending);
    return pending;
  }

  take(token: string): PendingSend | undefined {
    this.gc();
    const pending = this.items.get(token);
    if (!pending) return undefined;
    this.items.delete(token);
    return pending;
  }

  peek(token: string): PendingSend | undefined {
    this.gc();
    return this.items.get(token);
  }

  private gc(): void {
    const now = Date.now();
    for (const [token, item] of this.items) {
      if (now - item.createdAt > this.ttlMs) this.items.delete(token);
    }
  }
}
