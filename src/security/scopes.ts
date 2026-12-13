/** Never request https://mail.google.com/ (full mailbox, bypass-trash delete). */

export const OPENID_SCOPES = [
  "openid",
  "email",
  "profile",
] as const;

export const SCOPE_PACKS = {
  readonly: ["https://www.googleapis.com/auth/gmail.readonly"],
  draft: [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
  ],
  modify: [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.modify",
  ],
  send: [
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.modify",
    "https://www.googleapis.com/auth/gmail.send",
  ],
} as const;

export type ScopePack = keyof typeof SCOPE_PACKS;

export function scopesForPack(pack: ScopePack): string[] {
  return [...OPENID_SCOPES, ...SCOPE_PACKS[pack]];
}

export function describeScopePack(scopes: string[]): ScopePack {
  const set = new Set(scopes);
  if (set.has("https://www.googleapis.com/auth/gmail.send")) return "send";
  if (set.has("https://www.googleapis.com/auth/gmail.modify")) return "modify";
  if (set.has("https://www.googleapis.com/auth/gmail.compose")) return "draft";
  return "readonly";
}

export function assertNoFullMailboxScope(scopes: string[]): void {
  if (scopes.some((s) => s === "https://mail.google.com/")) {
    throw new Error(
      "Refusing full https://mail.google.com/ scope — use least-privilege Gmail scopes instead.",
    );
  }
}
