import { withBackoff } from "./backoff.js";
import type {
  CreateDraftInput,
  DraftResult,
  GmailBackend,
  Label,
  MessageDetail,
  ModifyLabelsInput,
  SearchOptions,
  SendMessageInput,
  SendResult,
  ThreadDetail,
} from "./types.js";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";

class GmailHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "GmailHttpError";
  }
}

function encodeRawMime(input: {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
}): string {
  const headers: string[] = [
    `To: ${input.to.join(", ")}`,
    `Subject: ${input.subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
  ];
  if (input.cc?.length) headers.push(`Cc: ${input.cc.join(", ")}`);
  if (input.bcc?.length) headers.push(`Bcc: ${input.bcc.join(", ")}`);
  if (input.inReplyTo) headers.push(`In-Reply-To: ${input.inReplyTo}`);
  if (input.references) headers.push(`References: ${input.references}`);
  const mime = `${headers.join("\r\n")}\r\n\r\n${input.bodyText}`;
  return Buffer.from(mime)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export class GmailRestBackend implements GmailBackend {
  private async request<T>(
    accessToken: string,
    path: string,
    init?: RequestInit,
  ): Promise<T> {
    return withBackoff(async () => {
      const res = await fetch(`${GMAIL_API}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          ...(init?.headers ?? {}),
        },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new GmailHttpError(
          `Gmail API ${res.status}: ${text.slice(0, 400)}`,
          res.status,
        );
      }
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    });
  }

  async searchMessages(accessToken: string, options: SearchOptions) {
    const params = new URLSearchParams();
    params.set("q", options.query);
    if (options.maxResults) params.set("maxResults", String(options.maxResults));
    if (options.pageToken) params.set("pageToken", options.pageToken);
    for (const id of options.labelIds ?? []) params.append("labelIds", id);
    return this.request<{
      messages?: Array<{ id: string; threadId: string }>;
      nextPageToken?: string;
      resultSizeEstimate?: number;
    }>(accessToken, `/messages?${params.toString()}`).then((data) => ({
      messages: (data.messages ?? []).map((m) => ({
        id: m.id,
        threadId: m.threadId,
      })),
      nextPageToken: data.nextPageToken,
      resultSizeEstimate: data.resultSizeEstimate,
    }));
  }

  async getMessage(
    accessToken: string,
    messageId: string,
    format: "full" | "metadata" | "minimal" = "full",
  ): Promise<MessageDetail> {
    const params = new URLSearchParams({ format });
    return this.request<MessageDetail>(
      accessToken,
      `/messages/${encodeURIComponent(messageId)}?${params}`,
    );
  }

  async getThread(accessToken: string, threadId: string): Promise<ThreadDetail> {
    return this.request<ThreadDetail>(
      accessToken,
      `/threads/${encodeURIComponent(threadId)}?format=full`,
    );
  }

  async createDraft(accessToken: string, input: CreateDraftInput): Promise<DraftResult> {
    const raw = encodeRawMime(input);
    return this.request<DraftResult>(accessToken, "/drafts", {
      method: "POST",
      body: JSON.stringify({
        message: {
          raw,
          threadId: input.threadId,
        },
      }),
    });
  }

  async sendMessage(accessToken: string, input: SendMessageInput): Promise<SendResult> {
    const raw = encodeRawMime(input);
    return this.request<SendResult>(accessToken, "/messages/send", {
      method: "POST",
      body: JSON.stringify({
        raw,
        threadId: input.threadId,
      }),
    });
  }

  async listLabels(accessToken: string): Promise<Label[]> {
    const data = await this.request<{ labels?: Label[] }>(accessToken, "/labels");
    return data.labels ?? [];
  }

  async modifyLabels(
    accessToken: string,
    input: ModifyLabelsInput,
  ): Promise<MessageDetail> {
    return this.request<MessageDetail>(
      accessToken,
      `/messages/${encodeURIComponent(input.messageId)}/modify`,
      {
        method: "POST",
        body: JSON.stringify({
          addLabelIds: input.addLabelIds ?? [],
          removeLabelIds: input.removeLabelIds ?? [],
        }),
      },
    );
  }
}
