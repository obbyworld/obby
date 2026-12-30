interface Holder {
  grant: (lock: object | null) => Promise<unknown>;
  settle: { resolve: (value: unknown) => void; reject: (e: Error) => void };
}

/** One named lock of the Web Locks API, which jsdom does not have. */
export function createFakeLocks() {
  let holder: Holder | null = null;
  const waiting: Holder[] = [];

  const hold = (next: Holder) => {
    holder = next;
    next.grant({}).then((value) => {
      if (holder === next) release();
      next.settle.resolve(value);
    }, next.settle.reject);
  };
  const release = () => {
    holder = null;
    const next = waiting.shift();
    if (next) hold(next);
  };

  return {
    /** Closes the tab that holds the lock. */
    release,
    request: (
      _name: string,
      { steal, ifAvailable }: LockOptions,
      grant: Holder["grant"],
    ) =>
      new Promise<unknown>((resolve, reject) => {
        const next = { grant, settle: { resolve, reject } };
        if (steal) {
          const robbed = holder;
          hold(next);
          robbed?.settle.reject(new DOMException("stolen", "AbortError"));
        } else if (!holder) hold(next);
        else if (ifAvailable) grant(null).then(resolve, reject);
        else waiting.push(next);
      }),
  };
}
