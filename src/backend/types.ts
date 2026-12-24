export type MessageSummary = {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
};

export type MessagePart = {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; size?: number };
  parts?: MessagePart[];
  headers?: Array<{ name: string; value: string }>;
};

export type MessageDetail = {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
  payload?: MessagePart;
  internalDate?: string;
};

export type ThreadDetail = {
  id: string;
  historyId?: string;
  messages?: MessageDetail[];
};

export type DraftResult = {
  id: string;
  message: { id: string; threadId: string; labelIds?: string[] };
};

export type SendResult = {
  id: string;
  threadId: string;
  labelIds?: string[];
};

export type Label = {
  id: string;
  name: string;
  type?: string;
  messageListVisibility?: string;
  labelListVisibility?: string;
};

export type SearchOptions = {
  query: string;
  maxResults?: number;
  pageToken?: string;
  labelIds?: string[];
};

export type CreateDraftInput = {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
};

export type SendMessageInput = {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
};

export type ModifyLabelsInput = {
  messageId: string;
  addLabelIds?: string[];
  removeLabelIds?: string[];
};

/**
 * Pluggable Gmail operations. MVP = REST; later Google Gmail MCP / gwscli.
 */
export interface GmailBackend {
  searchMessages(accessToken: string, options: SearchOptions): Promise<{
    messages: MessageSummary[];
    nextPageToken?: string;
    resultSizeEstimate?: number;
  }>;
  getMessage(accessToken: string, messageId: string, format?: "full" | "metadata" | "minimal"): Promise<MessageDetail>;
  getThread(accessToken: string, threadId: string): Promise<ThreadDetail>;
  createDraft(accessToken: string, input: CreateDraftInput): Promise<DraftResult>;
  sendMessage(accessToken: string, input: SendMessageInput): Promise<SendResult>;
  listLabels(accessToken: string): Promise<Label[]>;
  modifyLabels(accessToken: string, input: ModifyLabelsInput): Promise<MessageDetail>;
}
