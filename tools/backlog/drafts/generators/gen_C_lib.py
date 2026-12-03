"""Helpers for drafting area C (Admin) backlog JSON."""
FK = "XlHxTqtXj2tf95Hhx6WPWV"

F = {
    # A · Classic
    "A01": ("A01 · Dashboard", "142:4"),
    "A02": ("A02 · Orders", "142:241"),
    "A03": ("A03 · Order Detail", "142:548"),
    "A04": ("A04 · Products", "143:2"),
    "A05": ("A05 · Product Editor", "143:414"),
    "A06": ("A06 · Categories & Filters", "143:775"),
    "A07": ("A07 · Home Page Builder", "144:2"),
    "A08": ("A08 · Theme & Branding", "144:1531"),
    "A09": ("A09 · SEO Center", "144:1931"),
    "A10": ("A10 · Inventory & Showrooms", "145:785"),
    "A11": ("A11 · Reviews & Q&A", "145:1163"),
    "A12": ("A12 · PC Builder Rules", "145:1474"),
    "A13": ("A13 · Campaigns, Banners & Coupons", "145:1829"),
    "A14": ("A14 · Returns & Warranty (RMA)", "145:2215"),
    "A15": ("A15 · Customers", "145:2491"),
    "A16": ("A16 · Payments & Delivery", "146:785"),
    "A17": ("A17 · Staff & Roles", "146:1126"),
    "A18": ("A18 · Store, Legal & Notifications", "146:1482"),
    "A19": ("A19 · Reports & Analytics", "146:1837"),
    "A20": ("A20 · Pages, Blog & Menus", "146:2181"),
    # B · Modern
    "B01": ("B01 · Command Center (Home)", "148:786"),
    "B02": ("B02 · Promotion Rule Builder", "148:955"),
    "B03": ("B03 · Automation Builder", "148:1201"),
    "B04": ("B04 · Visual Site Editor", "149:785"),
    "B05": ("B05 · Order Pipeline (board)", "149:2125"),
    "B06": ("B06 · Product Editor + AI Copilot", "149:2435"),
    "B07": ("B07 · Apps & Integrations", "149:2674"),
    "B08": ("B08 · Promotions Hub", "150:1309"),
    "B09": ("B09 · End-to-end Workflows (map)", "150:1715"),
    "B10": ("B10 · Purchasing & Suppliers", "150:2025"),
    "B11": ("B11 · Customers & Dynamic Segments", "150:2292"),
    "B12": ("B12 · Owner mobile app (iOS / Android)", "150:2542"),
    "B13": ("B13 · Payment Gateways", "171:2615"),
    "B14": ("B14 · Shipments & Courier APIs", "176:2543"),
    "B15": ("B15 · Package Builder rules", "244:16934"),
    "B16": ("B16 · Demand (out-of-stock requests)", "244:17440"),
    "B17": ("B17 · Home hero (dynamic)", "248:1325"),
    # sections / pages
    "SEC_A": ("A · Classic sidebar admin (section)", "142:3"),
    "SEC_B": ("B · Modern workspace admin (section)", "148:785"),
    "DS": ("🎨 Design System page: Theme Colors (10 modes) + Appearance variables", "47:19608"),
    "VAR": ("✨ Variations & White-label Themes page", "47:19613"),
    "PRESETS": ("Layout presets section", "140:2277"),
    "PA": ("Preset A · Classic grid (default)", "140:2278"),
    "PB": ("Preset B · Editorial / visual", "140:3368"),
    "PC": ("Preset C · Deals-first / marketplace", "140:4610"),
    "SHOW": ("10 · White-label Theme Showcase (section)", "46:24193"),
    "T2": ("Theme 2 · Emerald + Amber", "46:24194"),
    "T3": ("Theme 3 · Crimson + Sky", "46:24591"),
    "T4": ("Theme 4 · Yellow + Black", "46:24988"),
    "T5": ("Theme 5 · Violet + Pink", "46:25385"),
    "DARK": ("Dark mode section (Appearance: Dark)", "167:73381"),
    "D1": ("D1 · Home — Dark", "167:73382"),
    "D2": ("D2 · Product — Dark", "167:74470"),
    "D3": ("D3 · Category — Dark", "167:75546"),
    "D4": ("D4 · Checkout — Dark", "167:76407"),
    "D5": ("D5 · Mihan Home — Dark", "167:78025"),
    "D6": ("D6 · Arvex Home — Dark", "167:79753"),
    "D7": ("D7 · Mobile Home — Dark", "167:80855"),
    "D8": ("D8 · Mobile Product — Dark", "167:80993"),
    "V1": ("V1 · Alternative header + vertical mega menu", "12:3164"),
    "V2": ("V2 · Home – Dark Gaming direction", "43:16637"),
    "V3": ("V3 · Home – Minimal Editorial direction", "43:16874"),
    "HEROSEC": ("05 · Home hero — 3 versions + dynamic (283:1159)", "246:14417"),
    "HA": ("Hero A · Split slider + side banners", "246:14418"),
    "HB": ("Hero B · Immersive scene + search", "246:14460"),
    "HC": ("Hero C · Night-colour story + Quick quote", "246:14516"),
    "HD": ("Hero · Dynamic (how it rotates)", "246:14578"),
    "STOCKSEC": ("04 · Stock states (283:1159)", "235:9415"),
    "S01": ("S-01 · Product card stock states", "235:9416"),
    "S02": ("S-02 · Product page — Out of stock", "235:9557"),
    "S03": ("S-03 · Request this product (modal)", "235:10552"),
    "S06": ("S-06 · States — success, errors, empty, loading", "243:13627"),
    "F21C": ("F-21c · Login — C · In-site", "252:47619"),
    "F22C": ("F-22c · Register — C · In-site", "252:48073"),
    "F22D": ("F-22d · Social sign-up — add mobile number", "252:49355"),
    "F31": ("F-31 · Account – Price & Stock Alerts", "252:52886"),
}


def link(key):
    name, nid = F[key]
    return f"- [{name}](https://www.figma.com/design/{FK}/?node-id={nid.replace(':', '-')}) ({nid})"


def body(summary, figma=(), spec=(), details="", ac=(), deps=(), oos=(), figma_note=None):
    out = ["## Summary", summary.strip(), "", "## Figma"]
    if figma:
        out += [link(k) for k in figma]
    if figma_note:
        out.append(f"- {figma_note}")
    if not figma and not figma_note:
        out.append("- None (no frame; behaviour comes from the spec)")
    out += ["", "## Spec"]
    out += [f"- {s}" for s in spec] if spec else ["- docs/admin-panel-spec.md"]
    out += ["", "## Details", details.strip() or "-", "", "## Acceptance criteria"]
    out += [f"- [ ] {a}" for a in ac]
    out += ["", "## Dependencies"]
    out += [f"- {d}" for d in deps] if deps else ["- None"]
    out += ["", "## Out of scope"]
    out += [f"- {o}" for o in oos] if oos else ["- Nothing beyond the details above"]
    return "\n".join(out)


def sub(title, milestone, labels, **kw):
    return {"title": title, "milestone": milestone, "labels": labels, "body": body(**kw)}


def epic(id, title, milestone, labels, depends_on, subs, **kw):
    return {"id": id, "title": title, "milestone": milestone, "labels": labels,
            "depends_on": depends_on, "body": body(**kw), "subs": subs}
