/** Per-account async mutex for concurrent refresh serialization. */
export class AccountLocks {
  private readonly chains = new Map<string, Promise<unknown>>();

  async withLock<T>(accountId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(accountId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const next = prev.then(() => gate);
    this.chains.set(accountId, next.catch(() => undefined));
    await prev.catch(() => undefined);
    try {
      return await fn();
    } finally {
      release();
      if (this.chains.get(accountId) === next) {
        this.chains.delete(accountId);
      }
    }
  }
}
