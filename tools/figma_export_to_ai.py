#!/usr/bin/env python3
"""Turn a Figma "Export" folder (PDF + SVG) into organised Illustrator-ready files.

Usage:
    python3 tools/figma_export_to_ai.py ~/Downloads/figma-export ~/Desktop/Brand-Assets-AI

For every exported PDF this writes:
    <out>/AI/<group>/<name>.ai    vector PDF saved with .ai extension (opens in Illustrator, fully editable)
    <out>/PDF/<group>/<name>.pdf  print-ready vector PDF
    <out>/SVG/<group>/<name>.svg  web vector
Groups come from the layer name: "Mihan Logo", "Arvex Logo", "Button", "Card", "Icons", and so on.

Illustrator saves .ai files as PDF-compatible documents, so a vector PDF with an .ai
extension opens in Illustrator with every path editable. To store them in Illustrator's
native format, use File > Scripts or Actions > Batch > "Save As .ai" once in Illustrator.
"""
import re
import shutil
import sys
from pathlib import Path


def group_for(name: str) -> str:
    n = name.lower()
    if n.startswith("card"):
        return "Visiting cards"
    if "mihan" in n:
        return "Mihan logos"
    if "arvex" in n:
        return "Arvex logos"
    if n.startswith("icon"):
        return "Icons"
    first = re.split(r"[ /=,]", name.strip())[0] or "Other"
    return first.title()


def safe(name: str) -> str:
    name = re.sub(r"[\\:*?\"<>|]", "-", name)
    return re.sub(r"\s+", " ", name).strip()


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, out = Path(sys.argv[1]).expanduser(), Path(sys.argv[2]).expanduser()
    if not src.is_dir():
        sys.exit(f"Not a folder: {src}")
    counts = {"ai": 0, "pdf": 0, "svg": 0}
    for f in sorted(src.rglob("*")):
        if f.suffix.lower() not in (".pdf", ".svg"):
            continue
        rel_name = safe(f.relative_to(src).with_suffix("").as_posix().replace("/", " - "))
        grp = group_for(rel_name)
        if f.suffix.lower() == ".pdf":
            for kind, ext in (("AI", ".ai"), ("PDF", ".pdf")):
                dest = out / kind / grp / f"{rel_name}{ext}"
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, dest)
                counts[ext[1:]] += 1
        else:
            dest = out / "SVG" / grp / f"{rel_name}.svg"
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, dest)
            counts["svg"] += 1
    print(f"Done: {counts['ai']} .ai, {counts['pdf']} .pdf, {counts['svg']} .svg -> {out}")


if __name__ == "__main__":
    main()
