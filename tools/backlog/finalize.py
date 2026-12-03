#!/usr/bin/env python3
"""Final pass: merge worker states, then rewrite every issue body with
(1) epic ids (A-01…) turned into issue links and (2) Figma screenshots embedded.

Usage: python3 -I finalize.py <repo> <merged.json> <screens_dir> [--dry-run]
Images are served from the `design-screens` branch: screens/<node-id>.jpg
Progress is saved to final_state.json, so re-running skips issues already patched.
"""
import json, os, re, subprocess, sys, time

REPO, SRC, SCREENS = sys.argv[1], sys.argv[2], sys.argv[3]
DRY = "--dry-run" in sys.argv
NO_IMAGES = "--no-images" in sys.argv  # links only; also rewrites issues that got images earlier
HERE = os.path.dirname(os.path.abspath(__file__))
IMG = f"https://github.com/{REPO}/blob/design-screens/screens/{{}}.jpg?raw=true"
FIG = re.compile(r"^(\s*)- \[([^\]]+)\]\(https://www\.figma\.com/design/XlHxTqtXj2tf95Hhx6WPWV/\?node-id=(\d+-\d+)\).*$")
IDS = re.compile(r"\b([A-D]-\d{2})\b")

state = {"issues": {}, "linked": []}
for f in ["state.json", "state_w1.json", "state_w2.json", "state_w3.json"]:
    p = os.path.join(HERE, f)
    if os.path.exists(p):
        s = json.load(open(p))
        state["issues"].update(s["issues"])
        state["linked"] = sorted(set(state["linked"]) | set(s["linked"]))
json.dump(state, open(os.path.join(HERE, "state_all.json"), "w"), indent=1)

done_path = os.path.join(HERE, "final_state_noimg.json" if NO_IMAGES else "final_state.json")
had_images = set(json.load(open(os.path.join(HERE, "final_state.json")))) if NO_IMAGES and os.path.exists(os.path.join(HERE, "final_state.json")) else set()
done = set(json.load(open(done_path))) if os.path.exists(done_path) else set()
have = set() if NO_IMAGES else {f[:-4] for f in os.listdir(SCREENS) if f.endswith(".jpg")}
data = json.load(open(SRC))
idmap = {k: v["number"] for k, v in state["issues"].items() if "/" not in k}

def render(body, is_epic):
    body = IDS.sub(lambda m: f"#{idmap[m.group(1)]}" if m.group(1) in idmap else m.group(1), body)
    out, imgs = [], []
    for ln in body.split("\n"):
        out.append(ln)
        m = FIG.match(ln)
        if m and m.group(3) in have:
            imgs.append((m.group(2), m.group(3)))
            if not is_epic:
                url = IMG.format(m.group(3))
                out.append(f'{m.group(1)}  <br><a href="{url}"><img src="{url}" alt="{m.group(2)}" width="560"></a>')
    txt = "\n".join(out)
    if is_epic and imgs:
        block = "\n".join(f'<a href="{IMG.format(i)}"><img src="{IMG.format(i)}" alt="{n}" width="280"></a>' for n, i in imgs)
        if len(imgs) > 4:
            block = f"<details><summary>Screens ({len(imgs)})</summary>\n\n{block}\n\n</details>"
        k = txt.find("## Spec")  # gallery goes right after the Figma section
        txt = (txt[:k] + block + "\n\n" + txt[k:]) if k != -1 else (txt + "\n\n" + block)
    return txt, len(imgs)

def gh_patch(num, body):
    for attempt in range(40):
        r = subprocess.run(["gh", "api", "-X", "PATCH", f"repos/{REPO}/issues/{num}", "--input", "-"],
                           input=json.dumps({"body": body}), capture_output=True, text=True)
        if r.returncode == 0:
            return
        err = r.stderr.lower()
        if "rate limit" in err or "abuse" in err or "429" in err:
            print("  rate limited, waiting 5 min", flush=True); time.sleep(300); continue
        if "http 5" in err or "timeout" in err or "connection" in err:
            time.sleep(20); continue
        raise RuntimeError(f"patch #{num} failed: {r.stderr}")
    raise RuntimeError("too many retries")

missing, patched, nimg = [], 0, 0
for e in data["epics"]:
    items = [(e["id"], e["body"], True)] + [(f"{e['id']}/{i}", s["body"], False) for i, s in enumerate(e["subs"])]
    for key, body, is_epic in items:
        if key not in state["issues"]:
            missing.append(key); continue
        if key in done:
            continue
        new, n = render(body, is_epic)
        nimg += n
        if new != body or key in had_images:
            if not DRY:
                gh_patch(state["issues"][key]["number"], new); time.sleep(1)
            patched += 1
        if not DRY:
            done.add(key); json.dump(sorted(done), open(done_path, "w"))
print(f"patched {patched}, images {nimg}, missing issues {len(missing)} {missing[:10]}")
