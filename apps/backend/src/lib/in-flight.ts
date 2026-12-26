/** Remembers calls that are still running, so that a stopping process can wait for them. */
export function inFlight() {
  const running = new Set<Promise<unknown>>();
  return {
    track<T>(call: Promise<T>): Promise<T> {
      running.add(call);
      const done = () => running.delete(call);
      call.then(done, done);
      return call;
    },
    /** Resolves when the calls running now have ended, well or not. */
    settled: () => Promise.allSettled(running),
  };
}
