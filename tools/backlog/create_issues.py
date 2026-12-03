#!/usr/bin/env python3
"""Create labels, milestones, epics and sub-issues on GitHub from the drafted JSON.

Usage: python3 -I create_issues.py <repo> <merged.json> [--dry-run]
Idempotent: progress is saved to state.json next to this script; re-running skips what exists.
"""
import json, subprocess, sys, time, os, re

REPO = sys.argv[1]
SRC = sys.argv[2]
DRY = "--dry-run" in sys.argv
HERE = os.path.dirname(os.path.abspath(__file__))
ARGS = dict(a[2:].split("=", 1) for a in sys.argv[3:] if a.startswith("--") and "=" in a)
STATE_PATH = ARGS.get("state", os.path.join(HERE, "state.json"))
ONLY = set(ARGS["only"].split(",")) if "only" in ARGS else None
SKIP_SETUP = "--skip-setup" in sys.argv
LINKS_ONLY = "--links-only" in sys.argv
state = json.load(open(STATE_PATH)) if os.path.exists(STATE_PATH) else {"issues": {}, "linked": []}

def save():
    json.dump(state, open(STATE_PATH, "w"), indent=1)

def gh(args, inp=None):
    if DRY:
        return "{}"
    # GitHub allows ~80 content-creating requests/min and ~500/hour; back off on any rate-limit reply.
    for attempt in range(40):
        r = subprocess.run(["gh"] + args, input=inp, capture_output=True, text=True)
        if r.returncode == 0:
            return r.stdout
        err = r.stderr.lower()
        if "rate limit" in err or "abuse" in err or "http 429" in err or "was submitted too quickly" in err:
            print(f"  rate limited, waiting 5 min (attempt {attempt + 1})", flush=True)
            time.sleep(300); continue
        if "sub_issues" in " ".join(args) and "http 422" in err and ("duplicate sub-issues" in err or "only have one parent" in err):
            return "{}"  # already linked by an earlier attempt that timed out
        if "http 5" in err or "timeout" in err or "connection" in err:
            time.sleep(20); continue
        raise RuntimeError(f"gh {' '.join(args[:4])} failed: {r.stderr}")
    raise RuntimeError("rate limited too many times")

data = json.load(open(SRC))

LABEL_COLORS = {"type": "5319e7", "area": "0e8a16", "priority": "d93f0b", "platform": "1d76db", "client": "fbca04", "phase": "c5def5"}
labels = sorted({l for e in data["epics"] for l in e["labels"] + [x for s in e["subs"] for x in s["labels"]]})
for l in ([] if SKIP_SETUP else labels):
    gh(["label", "create", l, "--repo", REPO, "--color", LABEL_COLORS.get(l.split(":")[0], "ededed"), "--force"])
print("labels:", len(labels))

ms_have = {} if DRY else {m["title"]: m["number"] for m in json.loads(gh(["api", f"repos/{REPO}/milestones?state=all&per_page=100"]) or "[]")}
for m in data["milestones"]:
    if SKIP_SETUP or m["title"] in ms_have:
        continue
    payload = {"title": m["title"], "description": m.get("description", "")}
    if m.get("due"):
        payload["due_on"] = f"{m['due']}T23:59:59Z"
    res = json.loads(gh(["api", f"repos/{REPO}/milestones", "--input", "-"], json.dumps(payload)) or "{}")
    ms_have[m["title"]] = res.get("number")
print("milestones:", len(data["milestones"]))

def create(key, title, body, labels, milestone):
    if key in state["issues"]:
        return state["issues"][key]
    if milestone not in ms_have:
        raise RuntimeError(f"unknown milestone {milestone!r} for {key}")
    payload = {"title": title, "body": body, "labels": labels, "milestone": ms_have[milestone]}
    res = json.loads(gh(["api", f"repos/{REPO}/issues", "--input", "-"], json.dumps(payload)) or "{}")
    state["issues"][key] = {"number": res.get("number"), "id": res.get("id")}
    if not DRY:
        save(); time.sleep(3)
    return state["issues"][key]

total = 0
for e in data["epics"]:
    if LINKS_ONLY or (ONLY and e["id"] not in ONLY):
        continue
    ep = create(e["id"], e["title"], e["body"], e["labels"], e["milestone"]); total += 1
    for i, s in enumerate(e["subs"]):
        key = f"{e['id']}/{i}"
        si = create(key, s["title"], s["body"], s["labels"], s["milestone"]); total += 1
        if key not in state["linked"] and not DRY:
            gh(["api", f"repos/{REPO}/issues/{ep['number']}/sub_issues", "-F", f"sub_issue_id={si['id']}"])
            state["linked"].append(key); save()
    print(f"{e['id']} #{ep['number']}: {len(e['subs'])} subs", flush=True)

# Replace epic ids (A-01 …) in bodies with real issue links
idmap = {k: v["number"] for k, v in state["issues"].items() if "/" not in k}
pat = re.compile(r"\b([A-D]-\d{2})\b")
if not DRY and (LINKS_ONLY or not ONLY):
    for e in data["epics"]:
        items = [(e["id"], e["body"])] + [(f"{e['id']}/{i}", s["body"]) for i, s in enumerate(e["subs"])]
        for key, body in items:
            if pat.search(body):
                new = pat.sub(lambda m: f"#{idmap[m.group(1)]}" if m.group(1) in idmap else m.group(1), body)
                gh(["api", "-X", "PATCH", f"repos/{REPO}/issues/{state['issues'][key]['number']}", "--input", "-"], json.dumps({"body": new}))
print("done, issues:", total)
