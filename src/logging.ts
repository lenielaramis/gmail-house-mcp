const SECRET_KEYS =
  /refresh[_-]?token|access[_-]?token|id[_-]?token|client_secret|authorization|code_verifier|vault_master_key/i;

function redactValue(key: string, value: unknown): unknown {
  if (SECRET_KEYS.test(key)) {
    return "[REDACTED]";
  }
  if (typeof value === "string" && value.length > 24 && /ya29\.|1\/|eyJ/.test(value)) {
    return "[REDACTED]";
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => redactValue(String(index), item));
  }
  if (value && typeof value === "object") {
    return redactObject(value as Record<string, unknown>);
  }
  return value;
}

export function redactObject<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    out[key] = redactValue(key, value);
  }
  return out as T;
}

export function safeJson(value: unknown): string {
  try {
    if (value && typeof value === "object") {
      return JSON.stringify(redactObject(value as Record<string, unknown>));
    }
    return JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
}

export const log = {
  info(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.error(`[info] ${message} ${safeJson(meta)}`);
    } else {
      console.error(`[info] ${message}`);
    }
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.error(`[warn] ${message} ${safeJson(meta)}`);
    } else {
      console.error(`[warn] ${message}`);
    }
  },
  error(message: string, meta?: Record<string, unknown>): void {
    if (meta) {
      console.error(`[error] ${message} ${safeJson(meta)}`);
    } else {
      console.error(`[error] ${message}`);
    }
  },
};
