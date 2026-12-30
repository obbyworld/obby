export interface RateLimit {
  /** False when the caller has to wait. */
  take: () => boolean;
}

export function createRateLimit(burst: number, perSecond: number): RateLimit {
  let available = burst;
  let refilledAt = performance.now();
  return {
    take() {
      const now = performance.now();
      available = Math.min(
        burst,
        available + ((now - refilledAt) / 1_000) * perSecond,
      );
      refilledAt = now;
      if (available < 1) return false;
      available -= 1;
      return true;
    },
  };
}
