export async function withBackoff<T>(
  fn: () => Promise<T>,
  options?: { retries?: number; baseMs?: number },
): Promise<T> {
  const retries = options?.retries ?? 4;
  const baseMs = options?.baseMs ?? 400;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = (err as { status?: number }).status;
      const retryable = status === 429 || status === 500 || status === 503;
      if (!retryable || attempt === retries) break;
      const jitter = Math.floor(Math.random() * 200);
      const delay = baseMs * 2 ** attempt + jitter;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastError;
}
