# Access matrix: who can do what, per system

Issue 126. One matrix per client installation. **This file is the role-level template and the record of what is set on GitHub.** Because the repository is public, it does not spell out where a rule is weaker than it should be: those findings go in the private register, and this file only says that they exist. A copy with people's names, key fingerprints and dates belongs in the client's private register (`docs/templates/account-register.md`), never in git: this repository is public.

**Last checked:** GitHub side 24 Dec 2026, from the GitHub API. Every other system: **to confirm with the owner** (nobody working from this repository can see those settings).

## Roles

| Role | Who that is |
|---|---|
| **Owner** | The platform owner: final say, owns the repository, approves production deploys and restores |
| **Lead / DevOps** | Works under the owner's delegation: reviews and merges, deploys, runs backups and restores |
| **Developer** | Writes code on feature branches and opens pull requests. No production access |
| **Client owner** | The shop's owner: holds the shop's accounts (Cloudflare, payment, courier, email), the Owner role in the admin and the backup key |
| **Client staff** | Named admin accounts with one role each (Order manager, Content & SEO, Writer and so on) |
| **Our support** | The Developer role in the shop admin: works only during support access the client owner gives, for 1, 24 or 72 hours |

## The matrix (what each role should hold)

`–` = no access. "By request" = given for a task and removed afterwards. The "Set today" column says whether the real setting has been compared with this row.

| System | Capability | Owner | Lead / DevOps | Developer | Client owner | Client staff | Set today |
|---|---|---|---|---|---|---|---|
| **GitHub** | Read code, issues, pull requests, CI logs | yes | yes | yes | yes (public) | yes (public) | Checked: the repository is public |
| GitHub | Push branches, open pull requests | yes | yes | yes (collaborator) | – | – | Checked: see "GitHub" below |
| GitHub | Merge to `main` | yes | yes (delegated) | – | – | – | Compared; the result is in the private register |
| GitHub | Change settings, secrets, rules, collaborators | yes | – | – | – | – | Checked: one admin |
| GitHub | Push a version tag (builds and publishes release images) | yes | yes | – | – | – | Compared; the result is in the private register |
| GitHub packages (GHCR) | Pull release images | yes | yes | – | – | – | To confirm (packages are meant to be private; the host uses a `read:packages` token) |
| **Server SSH** | Sign in as the deploy user (root-equivalent: deploy, restore, read the env file) | yes | yes, one key per person | – | by request | – | To confirm: list `authorized_keys` per host |
| Server SSH | Root login, password login | – | – | – | – | – | To confirm (`bootstrap-server.sh` turns both off) |
| **Production deploy** | Run `deploy.sh` on a host | approves each one | runs it after approval | – | – | – | By SSH access only; no GitHub environment exists |
| **Cloudflare** | Account: DNS, tunnel, WAF, Zero Trust | delegated, named | delegated, named, lowest role that works | – | account owner | – | To confirm: member list and roles |
| Cloudflare Access | Decide who may reach `admin.` | – | by request | – | yes | Manager, for Sales and Warehouse invites (when the staff sync is on) | To confirm: policy members; staff sync on or off |
| Cloudflare | API tokens (tunnel, staff sync, R2, purge) | – | creates, scoped, one per use | – | owns | – | To confirm: token list, scopes, IP filters |
| **R2** | Write backups (server token: Object Write, backup bucket only) | – | the host only | – | – | – | To confirm: the token cannot read or list |
| R2 | Read backups | yes | yes | – | yes | – | To confirm: who holds a read token |
| R2 | Media and private buckets (app tokens, one per bucket) | – | the host only | – | – | – | To confirm: scopes; private bucket has no public access |
| **Backup key** | Decrypt a backup (age private key) | – | – (borrowed for a restore, removed after) | – | holds it, plus one escrow copy | – | To confirm: two named holders, never on the server |
| **Restore** | Run `restore.sh` | approves each one | runs it, logged in the incident log | – | – | – | To confirm: no restore has been run yet |
| **Database** | Direct SQL (through the host only; no public port) | – | yes, through SSH | – | – | – | To confirm: Postgres, Redis and Meilisearch publish no port |
| **Medusa admin** | Owner role (roles, staff, settings, integrations) | – | – | – | yes | – | To confirm: list of active Owners per installation |
| Medusa admin | One working role | – | – | – | – | yes, named | To confirm: active accounts, each with two-factor |
| Medusa admin | Invite staff | – | – | – | Owner: any role except Owner (nobody is invited as Owner; the Owner can change the role afterwards) | Manager: Sales / Showroom and Warehouse / Stock only | Rule checked in the code. To confirm: who holds Owner and Manager |
| Medusa admin | Developer role. Does not edit shop settings, enter integration keys or export customers unless the client owner adds that to one support access (`settings.edit`: not VAT, the minimum margin, the order alert addresses, the courier tracking links or the password-reset and staff-invite messages; `integrations.keys.edit`: not the admin access, email, payment and courier connectors; those stay Owner only). Never refunds; cannot invite staff or change roles | – | support access given by the client owner, with a reason and an end time | – | – | – | To confirm: switched off now |
| Content admin (Payload) | Owner / writer accounts | – | – | – | yes | writers | To confirm: account list |
| **Secrets vault** | The installation's vault (env file copy, tokens, recovery codes) | yes | yes | – | yes | – | To confirm: which vault, who is in it |
| **Email provider** | Account and API keys (order and password emails) | – | delegated, by request | – | account owner | – | To confirm |
| Alert mailbox | Receives backup and audit alerts (`ALERT_EMAIL_TO`) | yes | yes | – | optional | – | To confirm: the addresses in each env file |
| **Analytics** (GA4, Search Console, Merchant Center) | View and edit | Editor, delegated | Editor, delegated | – | account owner | by the client owner's choice | To confirm |
| Error tracking, uptime | Dashboards and alerts | yes | yes | – | optional | – | To confirm; the uptime check is a GitHub workflow in this repository |

Every permission of every admin role: the default role table in [data-model.md §2.9](../architecture/data-model.md).

Rules behind the rows: `docs/templates/account-register.md` (the client owns every account, we get delegated access, named access only, two-factor everywhere, secrets in the vault).

## GitHub: what is set (24 Dec 2026)

Read with `gh api` (commands at the end). Roles only, no names.

**People**

| Role in GitHub | How many | Who (by role) |
|---|---|---|
| Admin (repository owner, a personal account) | 1 | Owner |
| Write (collaborator) | 0 | – |
| Pending invitations | 0 | – |
| Deploy keys | 0 | – (the repository is public, so a host can clone it without one) |

- The repository belongs to a **personal account**, not an organization. A personal repository has only two levels: the owner (admin) and collaborators (write). There is no read-only or triage role, no teams, and **no way to give a developer less than write access**.
- It is **public**: anyone can read the code, the issues, the pull requests and the CI logs. Nothing private may ever be written in any of them.
- `CODEOWNERS` names the owner for every path; code-owner review is **not** required by the rules.

**Rules on `main`** (a ruleset named `main`, active, no bypass list, plus the older branch protection with the same checks)

| Rule | Value |
|---|---|
| Changes only through a pull request | Yes |
| Approving reviews required | See the private register |
| Code-owner review required | See the private register |
| Required checks | `guardrails` · `lint · typecheck · test · build (every client)` · `backend integration tests` · `e2e (storefront + mock API)` |
| Branch must be up to date before merging | No |
| Force push to `main`, delete `main` | Blocked |
| Who may bypass the rules | See the private register |
| Merge methods allowed | Merge commit, squash, rebase (WORKFLOW asks for merge commits) |
| Branch deleted after merge | Yes |

**Actions and secrets**

| Setting | Value |
|---|---|
| Actions secrets | None |
| Actions variables | `IMAGE_PLATFORMS` |
| Default workflow token | Read-only; Actions cannot approve pull requests |
| Environments (`production` with required reviewers) | **None** |
| Webhooks | None |
| Secret scanning and push protection | On |
| Dependabot alerts | On |
| Dependabot security updates | Off |
| Tag rules | See the private register |

## What does not match issue 126 yet

1. **Production deploy approval.** How the owner's approval of a production deploy is enforced is not settled, so the box "a developer without approval rights cannot trigger a production deploy (test)" cannot be ticked yet. The findings and the options are in the private register; the owner decides.
2. **Review rules on `main`.** Compared with what a team of more than one needs; the findings are in the private register. Settle them **before the first collaborator is added**.
3. **Who may publish a release (version tags).** Same: findings in the private register, to settle before the first collaborator is added.
4. **"Backup files cannot be read with the server's token"** is the design (`infra/README.md` §2: Object Write only) but has not been tested from here. Test, on the owner's machine with the server's token: listing or downloading an object in the backup bucket must be refused.
5. **Deploy key:** `infra/README.md` §1 says the host clones with a read-only deploy key; GitHub has none. Harmless while the repository is public; needed again if it ever becomes private.

## To confirm with the owner (per installation)

Fill the private copy of this matrix with the answers; tick here only that it was done, with the date.

- [ ] Server: the lines in the deploy user's `authorized_keys` (one per person, who), root and password login off
- [ ] Cloudflare: account members and roles; API tokens with scope and IP filter; Access policy members; staff sync on or off
- [ ] R2: tokens per bucket and their permissions; the backup token is Object Write only; who holds a read token
- [ ] Backup key: the two holders; not on the server
- [ ] Database, Redis, Meilisearch: no published port on the host (`docker ps`, firewall)
- [ ] Medusa admin: active accounts by role, two-factor on each, Developer account off; Payload accounts
- [ ] Vault: which one, who is in it
- [ ] Email provider, analytics, error tracking: account owner and delegated users
- [ ] GHCR: packages private; who can pull

## Keeping it true

- Update the private copy whenever someone is added ([onboarding.md](onboarding.md)) or removed ([offboarding.md](offboarding.md)).
- Review every quarter (issue 127) and at each launch: re-run the commands below, compare with this page, and go through the "to confirm" list with the owner.

```sh
R=repos/<owner>/<repository>
gh api $R --jq '{visibility, owner_type: .owner.type, security_and_analysis}'
gh api $R/collaborators --jq '.[] | .role_name'          # roles only
gh api $R/invitations --jq 'length'
gh api $R/keys --jq 'length'
gh api $R/branches/main/protection
gh api $R/rulesets --jq '.[] | {id, name, enforcement, target}'   # then: gh api $R/rulesets/<id>
gh api $R/environments --jq '.environments[] | {name, rules: [.protection_rules[]?.type]}'
gh api $R/actions/secrets --jq '[.secrets[].name]'
gh api $R/actions/variables --jq '[.variables[].name]'
gh api $R/actions/permissions/workflow
```
