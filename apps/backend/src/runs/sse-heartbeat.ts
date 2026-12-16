import timers from 'node:timers/promises';

export async function* withSseHeartbeat(source: AsyncGenerator<string>) {
  let pending = source.next();
  try {
    for (;;) {
      const timer = new AbortController();
      const heartbeat = timers.setTimeout(15_000, null, {
        ref: false,
        signal: timer.signal,
      });
      const next = await Promise.race([pending, heartbeat]).finally(() =>
        timer.abort(),
      );
      if (!next) {
        yield ': heartbeat\n\n';
      } else {
        if (next.done) return;
        yield next.value;
        pending = source.next();
      }
    }
  } finally {
    await source.return(undefined);
  }
}
