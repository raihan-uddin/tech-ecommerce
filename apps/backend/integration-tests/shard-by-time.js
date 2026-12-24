// Splits the integration specs over the CI jobs by measured time (jest --shard=1/6): the longest
// spec first, each into the job with the least work so far. Jest's own split goes by a hash of the
// path, which left one job 4 minutes longer than another.
//
// spec-seconds.json holds each spec's usual seconds, taken from CI ("PASS … (25.5 s)"). It only
// balances: a spec without an entry (new or renamed) counts as a middling one and still runs, and
// an entry without a spec does nothing. CI checks that every spec is in exactly one job.
const path = require("node:path");
const seconds = require("./spec-seconds.json");

const sorted = Object.values(seconds).sort((a, b) => a - b);
const middling = sorted[Math.floor(sorted.length / 2)];
const nameOf = (test) =>
  path.relative(test.context.config.rootDir, test.path).split(path.sep).join("/");

module.exports = class ShardByTime {
  shard(tests, { shardIndex, shardCount }) {
    const load = Array(shardCount).fill(0);
    return tests
      .map((test) => ({ test, name: nameOf(test) }))
      .map((t) => ({ ...t, time: seconds[t.name] ?? middling }))
      .sort((a, b) => b.time - a.time || (a.name < b.name ? -1 : 1))
      .filter(({ time }) => {
        const least = load.indexOf(Math.min(...load));
        load[least] += time;
        return least === shardIndex - 1;
      })
      .map(({ test }) => test);
  }

  sort(tests) {
    return tests;
  }

  allFailedTests(tests) {
    return tests;
  }

  cacheResults() {}
};
