// Next's bundled path-to-regexp (the matcher behind next.config `headers()`), used by
// query-route.test.ts to check the edge cache rules the way Next reads them. It ships no types.
declare module "next/dist/compiled/path-to-regexp" {
  export function pathToRegexp(path: string): RegExp;
}
