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
