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

| Advisory | Package (path) | Why it is allow-listed | Remove when |
|---|---|---|---|
| GHSA-hrxw-jjj6-2g2j | `dompurify` 3.4.17 (`@medusajs/medusa` → `@medusajs/cloud`) | The flaw is in DOMPurify's `SAFE_FOR_TEMPLATES` option. `@medusajs/cloud` 2.23.1 calls `sanitize(html, { USE_PROFILES: { html: true } })` only, without that option (checked in its source, 4 Dec 2026). The package is pinned by Medusa and not ours to bump. | Medusa is upgraded: remove the id and run the audit again. |

Fixed on 4 Dec 2026 instead of allow-listed: `mysql2` (GHSA-3f6p-5ww8-9rcr) in `packages/catalogue-import`, raised to a patched version.

Moderate advisories do not fail CI. Look at them with `pnpm audit --prod` when upgrading.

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

Scan the shop host only. `admin.` and `cms.` belong to Medusa and Payload; `api.` answers JSON and is covered by the integration tests.

## What to do with the findings
- Compare with the expected headers in `infra/README.md` ("Security headers"). The shop's policy allows inline scripts on purpose (explained there), so ZAP reports `script-src 'unsafe-inline'`: that one is accepted.
- Anything else at medium or above: open an issue labelled `area:infra` with the report line, not the whole report.
- Record the date and result of each scan on the launch issue.

**Not yet run:** no staging host exists (4 Dec 2026).
