#!/usr/bin/env python3
"""Project status in one command: milestones, PRs + CI, branches, blocked work, owner decisions.

Usage: python3 tools/status/status.py [--markdown]   (needs the gh CLI, logged in)
Used by the lead at the start of every session and by the daily status workflow.
"""
import json, subprocess, sys, datetime as dt

REPO = "raihan-uddin/tech-ecommerce"
MD = "--markdown" in sys.argv

def gh(*args):
    r = subprocess.run(["gh", *args], capture_output=True, text=True)
    if r.returncode != 0:
        raise SystemExit(f"gh {' '.join(args[:3])} failed: {r.stderr.strip()}")
    return json.loads(r.stdout or "null")

now = dt.datetime.now(dt.timezone.utc)
def age(ts):
    d = now - dt.datetime.fromisoformat(ts.replace("Z", "+00:00"))
    return f"{d.days}d" if d.days else f"{d.seconds // 3600}h"

out = []
h = (lambda t: out.append(f"\n## {t}\n")) if MD else (lambda t: out.append(f"\n=== {t} ==="))
out.append(f"# Project status · {now:%Y-%m-%d %H:%M} UTC" if MD else f"PROJECT STATUS {now:%Y-%m-%d %H:%M} UTC")

# Milestones
h("Milestones")
ms = gh("api", f"repos/{REPO}/milestones?state=all&per_page=100&sort=due_on")
if MD: out += ["| Milestone | Due | Done | Open | Progress |", "|---|---|---|---|---|"]
for m in ms:
    tot = m["open_issues"] + m["closed_issues"]; pct = round(100 * m["closed_issues"] / tot) if tot else 0
    due = (m["due_on"] or "")[:10] or "rolling"
    late = m["due_on"] and m["open_issues"] and dt.datetime.fromisoformat(m["due_on"].replace("Z", "+00:00")) < now
    flag = " ⚠️ overdue" if late else ""
    bar = "█" * (pct // 10) + "░" * (10 - pct // 10)
    out.append(f"| {m['title']} | {due} | {m['closed_issues']} | {m['open_issues']} | {bar} {pct}%{flag} |" if MD
               else f"{m['title'][:40]:40} due {due:10} {bar} {pct:3}% ({m['closed_issues']}/{tot}){flag}")

# Pull requests
h("Open pull requests")
prs = gh("pr", "list", "--repo", REPO, "--state", "open", "--limit", "50",
         "--json", "number,title,headRefName,createdAt,isDraft,reviewDecision,statusCheckRollup,mergeable")
if not prs: out.append("- none" if MD else "none")
for p in prs:
    checks = p.get("statusCheckRollup") or []
    states = {(c.get("conclusion") or c.get("status") or "").upper() for c in checks}
    ci = "no CI" if not checks else ("❌ failing" if "FAILURE" in states else ("⏳ running" if states & {"IN_PROGRESS", "QUEUED", "PENDING"} else "✅ green"))
    conflict = " ⚠️ conflicts" if p.get("mergeable") == "CONFLICTING" else ""
    stale = " ⚠️ waiting >3d" if (now - dt.datetime.fromisoformat(p["createdAt"].replace("Z", "+00:00"))).days > 3 else ""
    line = f"#{p['number']} {p['title'][:70]} ({p['headRefName']}) · {ci}{conflict}{stale} · {age(p['createdAt'])} old"
    out.append(f"- {line}" if MD else line)

# Branches with no PR
h("Branches without a PR")
branches = [b["name"] for b in gh("api", f"repos/{REPO}/branches?per_page=100")]
with_pr = {p["headRefName"] for p in prs}
loose = [b for b in branches if b not in with_pr and b != "main"]
out += [f"- {b}" if MD else b for b in loose] or ["- none" if MD else "none"]

# Work in progress / blocked (status labels)
for label, title in [("status:in-progress", "In progress"), ("status:blocked", "Blocked"), ("status:in-review", "In review")]:
    items = gh("issue", "list", "--repo", REPO, "--label", label, "--state", "open", "--limit", "50", "--json", "number,title,updatedAt")
    h(f"{title} ({len(items)})")
    for i in items:
        stale = " ⚠️ no update >2d" if (now - dt.datetime.fromisoformat(i["updatedAt"].replace("Z", "+00:00"))).days > 2 else ""
        out.append(f"- #{i['number']} {i['title'][:80]}{stale}" if MD else f"#{i['number']} {i['title'][:80]}{stale}")
    if not items: out.append("- none" if MD else "none")

# CI on recent runs
h("Recent CI failures")
runs = gh("run", "list", "--repo", REPO, "--limit", "20", "--json", "name,headBranch,conclusion,createdAt,url")
fails = [r for r in runs if r.get("conclusion") == "failure"]
out += [f"- {r['name']} on {r['headBranch']} · {age(r['createdAt'])} ago · {r['url']}" for r in fails[:8]] or ["- none" if MD else "none"]

# Owner decisions
h("Owner decisions (#1)")
body = gh("issue", "view", "1", "--repo", REPO, "--json", "body")["body"]
open_q = body.count("- [ ]"); done_q = body.count("- [x]") + body.count("- [X]")
out.append(f"{done_q} answered · **{open_q} still open**" if MD else f"{done_q} answered, {open_q} open")

print("\n".join(out))
