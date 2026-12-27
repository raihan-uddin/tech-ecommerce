# Security scans: dependency audit and ZAP baseline

Source: final security review (#35, #371). Run both before launch and after any release that adds pages, routes or dependencies.

## 1. Dependency audit (runs in CI on every pull request)
```sh
pnpm audit --prod --audit-level high
```
It fails on a **high** or **critical** advisory in anything that ships to production. When it fails:

1. Read the advisory and the path pnpm prints.
2. **Fix it** if a patched version exists: raise the pinned version in the `package.json` that owns it, run `pnpm install`, run the tests.
3. Only when it cannot be fixed, or does not apply to how we use the package, **allow-list that one advisory by id** in the root `package.json` (`pnpm.auditConfig.ignoreGhsas`) and add a row to the table below with the reason. Never ignore by severity, by package, or with `|| true`.

No advisory is allow-listed at the moment (`pnpm.auditConfig.ignoreGhsas` is absent). The `dompurify` one (GHSA-hrxw-jjj6-2g2j) was removed on 12 Dec 2026 when `pnpm.overrides` raised dompurify to 3.5.0.

| Advisory | Package (path) | Why it is allow-listed | Remove when |
|---|---|---|---|

Transitive fixes use `pnpm.overrides` in the root `package.json`, scoped to the affected range so unaffected old majors stay (12 Dec 2026: dompurify, ajv 8, glob 13/14, css-what, uuid; this also moved minimatch 10.2.6 to 11.0.10 through glob 14.0.6). Drop an override once its parent ships a patched dependency itself.

Some overrides only hold back a version that was under a week old when we upgraded. They fix nothing; drop them from the date given, at the next upgrade:

| Override | Held at | Newer version, published | Drop from |
|---|---|---|---|
| `lru-cache@^11.0.0` | 11.6.0 | 11.6.6, 22 Dec 2026 | 29 Dec 2026 |
| `png-js@^3.0.0` (on the live server, through pdfkit) | 3.0.0, not lower | 3.2.0, 20 Dec 2026 | 28 Dec 2026 |
| `@ungap/structured-clone@^1.0.0` (tests only) | 1.4.0 | 1.4.1, 24 Dec 2026 | 1 Jan 2027 |
| `glob@15>minimatch` | 11.0.19 | 11.0.27, 26 Dec 2026 | 2 Jan 2027 |
| `glob@15>path-scurry` | 4.1.4 | 4.1.6, 26 Dec 2026 | 2 Jan 2027 |
| `minimatch@11.0.19>@isaacs/nonrecursive-glob-match` | 1.1.9 | 1.1.13, 25 Dec 2026 | with `minimatch` |

Fixed on 4 Dec 2026 instead of allow-listed: `mysql2` (GHSA-3f6p-5ww8-9rcr) in `packages/catalogue-import`, raised to a patched version.

Moderate advisories do not fail CI. Look at them with `pnpm audit --prod` when upgrading.

**Checked on 24 Dec 2026 (issue 17):** a throwaway branch that added `lodash@4.17.20` (two high advisories) failed the job `lint · typecheck · test · build (every client)` at the step *Dependency audit*, and every later step was skipped (pull request 1644, closed unmerged, branch deleted). On `main` the same command passes with 3 moderate advisories.

Weekly update pull requests come from Dependabot (`.github/dependabot.yml`): grouped minor and patch updates for npm, GitHub Actions, the release images' base image and the Compose service images, on Monday mornings. Medusa and Next.js majors are not proposed; plan them.

## 2. ZAP baseline scan of staging
A passive scan: it crawls the site and reports missing headers, cookie flags, information leaks and similar. It sends no attacks, so it is safe on staging. **Never point any scanner at production without the owner's approval, and never use ZAP's active or full scan on production.**

From your own machine (Docker needed), against the staging shop:

```sh
mkdir -p zap && docker run --rm -t -v "$PWD/zap:/zap/wrk:rw" ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t https://staging.<domain> -m 5 -r zap-baseline.html -J zap-baseline.json
```

- `-t` the address to scan, `-m 5` crawl for five minutes, `-r`/`-J` write the report into `./zap/`.
- Exit code 0 = no warnings; 2 = warnings only; 1 = at least one failure. Read the HTML report either way.
- The `zap/` folder holds the report: do not commit it.

**Staging is behind Cloudflare Access**, so a plain scan only sees the Access login page. Give the scanner a way in for the time of the scan (**unverified, choose on staging**):
- an Access **service token** for the staging application, sent on every request with ZAP's replacer options, added to the command above:
  ```sh
  -z "-config replacer.full_list(0).description=cf-id -config replacer.full_list(0).enabled=true -config replacer.full_list(0).matchtype=REQ_HEADER -config replacer.full_list(0).matchstr=CF-Access-Client-Id -config replacer.full_list(0).replacement=<client id> -config replacer.full_list(1).description=cf-secret -config replacer.full_list(1).enabled=true -config replacer.full_list(1).matchtype=REQ_HEADER -config replacer.full_list(1).matchstr=CF-Access-Client-Secret -config replacer.full_list(1).replacement=<client secret>"
  ```
  Create the token for the scan and delete it afterwards. It is a secret: keep it out of shell history and the report.
- or a short-lived Access policy that lets your own IP address in, removed straight after.

Scan the shop host only. `admin.` belongs to Medusa (`/app`) and Payload (`/cms`); `api.` answers JSON and is covered by the integration tests.

## 3. No secrets in the release images (runs on every release tag)
`.github/workflows/release.yml` builds each image into the runner first, runs `tools/guardrails/check-image-secrets.sh` on it, and pushes only when it passes (issue 124). It reads:
- the **build history** (`docker history --no-trunc`): an `ENV`, `ARG` or build-arg whose name says it is a secret (`…SECRET…`, `…PASSWORD…`, `…TOKEN…`, `…API_KEY…`, `…PRIVATE_KEY…`, `…ACCESS_KEY…`, `DATABASE_URL`, `REDIS_URL`, `…_DSN`) and that has a value, a URL with a password in it, or a private key;
- the **files** (`docker export`): `.env`, `.env.*` and `*.env` (`.env.example` is allowed), SSH keys, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, and a `.git` folder. `node_modules`, `/usr` and `/etc/ssl` are skipped (packages ship test keys; the system holds public certificates).

It prints names and paths, never values. Try it on any local image: `bash tools/guardrails/check-image-secrets.sh <image>`. Its self-test (`tools/guardrails/test-check-image-secrets.sh`, in the guardrails job of every pull request) builds a clean image and one bad image per kind of secret, from made-up files.

**When a release stops here:** nothing was pushed. Remove the secret from the Dockerfile, the build arguments or the build context (`.dockerignore`), and if it was a real one, rotate it ([rotate-secrets.md](rotate-secrets.md)): the build log and the build cache have seen it. A public build-time value that only looks like a secret by its name should be renamed; do not weaken the check for it without a review.

It checks names and file names, not file contents: a secret pasted into a source file is the job of gitleaks (guardrails, every pull request).

## What to do with the findings
- Compare with the expected headers in `infra/README.md` ("Security headers"). The shop's policy allows inline scripts on purpose (explained there), so ZAP reports `script-src 'unsafe-inline'`: that one is accepted.
- Anything else at medium or above: open an issue labelled `area:infra` with the report line, not the whole report.
- Record the date and result of each scan on the launch issue.

**Not yet run:** no staging host exists (4 Dec 2026).
