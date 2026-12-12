# Security policy

## Reporting a vulnerability

Please **do not** open a public issue, pull request or discussion for a security problem.

Report it privately through GitHub: **Security → Report a vulnerability** on this repository
(private vulnerability reporting). Include what you found, where (URL, route or file), how to
reproduce it, and the impact you expect.

What happens next:

- We acknowledge the report within **3 working days**.
- We confirm or rule out the problem and agree a fix date with you, usually within **14 days**
  for high or critical issues.
- We tell you when the fix is deployed and credit you in the advisory if you wish.

## Scope

- This repository: the storefront, the Medusa backend and admin extensions, infrastructure
  scripts and CI.
- The live shops built from it, within their normal public and customer-account use.

Out of scope: denial of service and load testing, social engineering, physical attacks, and
findings in third-party services (payment gateways, couriers, Cloudflare) that belong to those
vendors.

## Rules for testing

- Use only accounts and data you own. Never access, change or delete other people's data.
- No automated scanning that degrades a live shop, and no bypassing of bot protection.
- Stop and report as soon as you can show the problem.

## Supported versions

Only the latest release on `main` is supported. Fixes are not back-ported.
