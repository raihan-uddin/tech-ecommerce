#!/usr/bin/env python3
"""Give a new issue a milestone from its labels (docs/WORKFLOW.md §6).

    python3 tools/issues/milestone.py <issue-number>   # used by .github/workflows/issue-milestone.yml
    python3 tools/issues/milestone.py --self-test

An issue that already has a milestone is left alone. Otherwise the first rule below that matches its
labels picks the milestone. When none matches (no `area:*` label), the issue gets one comment asking
for the labels and a milestone. Needs `gh` with GH_TOKEN and GITHUB_REPOSITORY.
"""
import json
import os
import subprocess
import sys

# First match wins. Owner decision 25 Dec 2026; keep in step with WORKFLOW §6.
RULES = [
    (lambda L: "area:builder" in L, "P2 · CCTV Package Builder"),
    (lambda L: "client:arvex" in L, "Arvex rollout"),
    (lambda L: "phase:post-launch" in L and "area:admin" in L, "P4 · Admin growth"),
    (lambda L: "phase:post-launch" not in L and bool({"priority:p0", "priority:p1"} & L), "TMEBD launch"),
    (lambda L: "area:cms" in L, "S7 · CMS, content & Bangla"),
    (lambda L: any(x.startswith("area:") for x in L), "S8 · Hardening & launch"),
]
MARKER = "<!-- issue-milestone:asked -->"


def pick(labels):
    """The milestone title for these labels, or None."""
    labels = set(labels)
    return next((title for test, title in RULES if test(labels)), None)


def gh(*args):
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True).stdout


def main(number):
    repo = os.environ["GITHUB_REPOSITORY"]
    issue = json.loads(gh("api", f"repos/{repo}/issues/{number}"))
    if issue.get("pull_request") or issue.get("milestone"):
        return
    title = pick(l["name"] for l in issue["labels"])
    if title:
        milestones = json.loads(gh("api", f"repos/{repo}/milestones?state=open&per_page=100"))
        found = next((m for m in milestones if m["title"] == title), None)
        if found:
            gh("api", "-X", "PATCH", f"repos/{repo}/issues/{number}", "-F", f"milestone={found['number']}", "--silent")
            print(f"#{number}: milestone {title}")
            return
        print(f"#{number}: milestone {title!r} is not open; asking instead")
    comments = json.loads(gh("api", f"repos/{repo}/issues/{number}/comments?per_page=100"))
    if any(MARKER in c["body"] for c in comments):
        return
    body = (
        f"{MARKER}\nThis issue has no milestone, and its labels do not say which one it belongs to. "
        "Please add an `area:*` label (and `priority:*`) or set a milestone yourself: "
        "see docs/WORKFLOW.md §6."
    )
    gh("api", "-X", "POST", f"repos/{repo}/issues/{number}/comments", "-f", f"body={body}", "--silent")
    print(f"#{number}: asked for labels")


def self_test():
    cases = [
        (["area:builder", "priority:p0"], "P2 · CCTV Package Builder"),
        (["area:integration", "client:arvex", "priority:p1"], "Arvex rollout"),
        (["area:admin", "phase:post-launch", "priority:p1"], "P4 · Admin growth"),
        (["area:storefront", "priority:p1"], "TMEBD launch"),
        (["area:backend", "priority:p0"], "TMEBD launch"),
        (["area:cms", "priority:p2"], "S7 · CMS, content & Bangla"),
        (["area:cms", "priority:p1"], "TMEBD launch"),
        (["area:storefront", "phase:post-launch", "priority:p1"], "S8 · Hardening & launch"),
        (["area:backend"], "S8 · Hardening & launch"),
        (["type:bug", "priority:p1"], "TMEBD launch"),
        (["type:bug"], None),
        ([], None),
    ]
    bad = [(l, want, pick(l)) for l, want in cases if pick(l) != want]
    for labels, want, got in bad:
        print(f"FAIL {labels}: want {want}, got {got}")
    print(f"{len(cases) - len(bad)}/{len(cases)} passed")
    return 1 if bad else 0


if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        sys.exit(self_test())
    if len(sys.argv) != 2 or not sys.argv[1].isdigit():
        sys.exit(__doc__)
    main(sys.argv[1])
