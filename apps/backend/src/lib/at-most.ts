/**
 * At most `max` of these run at once in this process; the others wait in line and hold nothing
 * meanwhile. For work that keeps a database connection from start to end and uses others as well.
 *
 * Whoever is not started `until` then (a time in ms) gets `busy()` thrown, and `work` never runs.
 * Never start one inside another of the same line: use a line of its own.
 */
export function atMost(max: number) {
  let running = 0;
  const line: (() => void)[] = [];
  return async function inLine<T>(
    until: number,
    busy: () => Error,
    work: () => Promise<T>,
  ): Promise<T> {
    if (running < max) running++;
    else {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          line.splice(line.indexOf(start), 1);
          reject(busy());
        }, until - Date.now());
        line.push(start);
      });
    }
    try {
      return await work();
    } finally {
      const next = line.shift();
      if (next)
        next(); // takes this place
      else running--;
    }
  };
}

/** One at a time for each key, in a line of its own (`atMost`); a line goes with its last one. */
export function onePerKey() {
  const lines = new Map<string, { inLine: ReturnType<typeof atMost>; users: number }>();
  return async function inLineOf<T>(
    key: string,
    until: number,
    busy: () => Error,
    work: () => Promise<T>,
  ): Promise<T> {
    const line = lines.get(key) ?? { inLine: atMost(1), users: 0 };
    lines.set(key, line);
    line.users++;
    try {
      return await line.inLine(until, busy, work);
    } finally {
      if (!--line.users) lines.delete(key);
    }
  };
}
