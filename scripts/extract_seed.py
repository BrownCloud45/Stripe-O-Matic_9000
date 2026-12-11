"""Build data/seed.json from a PCI estimating workbook (ITEMS + TAKE-OFF + Quote tabs).

Usage: python3 scripts/extract_seed.py "<workbook.xlsx>" data/seed.json
"""
import json, re, sys, warnings
import openpyxl

warnings.filterwarnings("ignore")
src, out = sys.argv[1], sys.argv[2]
wb = openpyxl.load_workbook(src, data_only=True)

# ---- SF ratios per take-off column (TAKE-OFF row 4 headers / row 25 ratios) ----
to = wb["TAKE-OFF"]
ratio_by_header = {}
for col in range(3, 60):
    h = to.cell(4, col).value
    r = to.cell(25, col).value
    if h is not None and isinstance(r, (int, float)):
        ratio_by_header[str(h).replace("\n", " ").strip()] = float(r)

def sf_ratio(code):
    m = re.match(r"D[ .](\d+[A-Z]?)", code)
    if m and m.group(1) in ratio_by_header:
        return ratio_by_header[m.group(1)]
    alias = {
        '12" T': '12"', '24" T': '24" (SF)', "TYPE I T": "TYPE I 10'", "TYPE IV T": "TYPE IV",
        "TYPE VI T": "TYPE VI", "TYPE VII T": "TYPE VII", "STOP T": "STOP", "STOP AHEAD T": "STOP AHEAD",
        "SIGNAL AHEAD T": "SIGNAL AHEAD", "SCHOOL T": "SCHOOL", '"25" T': '"25"', "RXR T": "RXR",
    }
    return ratio_by_header.get(alias.get(code, ""), None)

MATERIAL = {"T": "Thermoplastic", "PF": "Preformed thermoplastic", "MMA": "MMA", "E": "Epoxy"}
RPM_NAMES = {
    "A": "Type A non-reflective marker (white)", "AY": "Type AY non-reflective marker (yellow)",
    "B": "Type B blue reflective marker", "C": "Type C two-way reflective marker (white/red)",
    "D": "Type D two-way reflective marker (yellow)", "DB": "Type D/B blue hydrant marker",
    "G": "Type G one-way reflective marker (clear)", "H": "Type H one-way reflective marker (yellow)",
    "RY": "Type R/Y reflective marker (red/yellow)",
}
SIGN_NAMES = {
    "IS": "Install sign & post", "SS": "Sign on existing post", "RL": "Relocate sign & post",
    "RS": "Remove sign", "RLSS": "Relocate sign to existing post",
}

def describe(code, unit):
    c = code.strip()
    m = re.match(r'^D[ .](\d+[A-Z]?)\s*(T)?\s*(\d+)?$', c)
    if m:
        det, mat, w = m.groups()
        name = f"Caltrans Detail {det}"
        parts = []
        if mat: parts.append("Thermo")
        if w: parts.append(f'{w}"')
        return ("Striping", name + (" · " + " · ".join(parts) if parts else ""),
                f"INSTALL {'THERMOPLASTIC ' if mat else ''}TRAFFIC STRIPE (DETAIL {det})",
                "Thermoplastic" if mat else "", "line")
    m = re.match(r"^TYPE (A|AY|B|C|D|DB|G|H|RY)( E)?$", c)
    if m:
        t, e = m.groups()
        adh = "Epoxy" if e else "Bitumen"
        return ("RPMs", f"{RPM_NAMES[t]} · {adh}",
                f"INSTALL PAVEMENT MARKER {RPM_NAMES[t].split(' marker')[0].upper()} ({adh.upper()})", adh, "count")
    if c in SIGN_NAMES:
        return ("Signs", SIGN_NAMES[c], SIGN_NAMES[c].upper(), "", "count")
    if c.startswith("TRAFFIC CONTROL"):
        return ("Traffic Control", "Traffic control · 1 man", "TRAFFIC CONTROL (1 MAN)", "", "count")
    if c == "LAYOUT":
        return ("Layout & Removals", "Layout of traffic striping", "LAYOUT OF TRAFFIC STRIPING", "", "line")
    if c.startswith("REMOVAL"):
        what = "traffic striping" if "STRIPING" in c else "pavement markings"
        return ("Layout & Removals", f"Removal of {what}", f"REMOVE EXISTING {what.upper()}", "", "area")
    # pavement markings / legends
    mat = ""
    base = c
    mm = re.match(r"^(.*?)\s+(T|PF|MMA)$", c)
    if c.startswith("GREEN"):
        base, mat = "Green", MATERIAL.get(c.split()[-1], c.split()[-1])
    elif mm:
        base, m2 = mm.groups()
        mat = MATERIAL[m2]
    label = base.strip().replace('"', '"')
    nice = label.title() if not label.startswith('"') else label
    if re.match(r'^\d+"$', label):
        nice = f'{label} line'
    if re.match(r'^"\d+"$', label):
        nice = f'Speed legend {label}'
    if label.startswith("TYPE "):
        nice = f"Arrow {label}".replace("TYPE", "Type")
    nice = {"Rxr": "RXR railroad crossing", "Green": "Green bike lane", "Is": "IS"}.get(nice, nice)
    method = {"LF": "line", "SF": "area", "EA": "count"}.get(unit, "count")
    name = nice + (f" · {mat}" if mat else "")
    quote = f"INSTALL {label.upper()} PAVEMENT MARKING" + (f" ({mat.upper()})" if mat else "")
    return ("Markings" if c != "TEXAS" else "Other", name, quote, mat, method)

YELLOW_RPM = {"D", "H", "AY"}
def seed_color(code, cat, rpm_type):
    """Paint color for drawing. Striping takes it from the detail's RPM type (D/H markers = yellow line)."""
    if code.startswith("GREEN"):
        return "Green"
    m = re.match(r"^TYPE (A|AY|B|C|D|DB|G|H|RY)( E)?$", code)
    if m:
        t = m.group(1)
        return "Yellow" if t in YELLOW_RPM else "Blue" if t in ("B", "DB") else "Red" if t == "RY" else "White"
    if cat == "Striping":
        return "Yellow" if (rpm_type or "").strip().upper() in YELLOW_RPM else "White"
    if cat == "Markings":
        return "White"
    return ""

items_ws = wb["ITEMS"]
items = []
seen = set()
for r in range(2, items_ws.max_row + 1):
    code = items_ws.cell(r, 1).value
    if not code:
        continue
    code = str(code).strip()
    if code in seen:
        continue
    seen.add(code)
    unit = items_ws.cell(r, 2).value or "EA"
    width = items_ws.cell(r, 4).value
    rpm_spacing = items_ws.cell(r, 6).value
    rpm_type = items_ws.cell(r, 7).value
    floor_p, ceil_p = items_ws.cell(r, 12).value, items_ws.cell(r, 13).value
    ceil_q, floor_q = items_ws.cell(r, 14).value, items_ws.cell(r, 15).value
    cat, name, quote, mat, method = describe(code, unit)
    width_m = re.search(r'^(\d+)"', code) or re.search(r'^D[ .]\d+[A-Z]? T (\d+)$', code)
    if not width and width_m:
        width = int(width_m.group(1))
    qty_factor = 1
    if code in ('24" T', '24" PF'):
        method, qty_factor = "line", 2  # measured as LF of 24" bar, billed in SF
    priced = all(isinstance(v, (int, float)) for v in (floor_p, ceil_p, ceil_q, floor_q))
    items.append({
        "code": code,
        "name": name,
        "quoteDescription": quote,
        "category": cat,
        "unit": unit,
        "material": mat,
        "widthIn": width,
        "color": seed_color(code, cat, rpm_type),
        "lineStyle": "solid", "skipStripeFt": None, "skipGapFt": None,
        "method": method,
        "qtyFactor": qty_factor,
        "sfRatio": sf_ratio(code),
        "rpmSpacingFt": rpm_spacing,
        "rpmType": rpm_type,
        "pricing": {
            "floorPrice": floor_p if priced else None,
            "ceilingPrice": ceil_p if priced else None,
            "ceilingQty": ceil_q if priced else None,
            "floorQty": floor_q if priced else None,
        },
        "keywords": "",
        "auto": code in ("LAYOUT", "REMOVAL STRIPING", "REMOVAL MARKINGS"),
        "active": bool(priced),
    })

# extra items used on the bid schedule but not on ITEMS
items.append({
    "code": "STRIPING INVENTORY", "name": "Striping inventory / referencing",
    "quoteDescription": "STRIPING INVENTORY / REFERENCING", "category": "Layout & Removals", "unit": "LS",
    "material": "", "widthIn": None, "color": "", "method": "count", "qtyFactor": 1, "sfRatio": None,
    "rpmSpacingFt": None, "rpmType": None,
    "pricing": {"floorPrice": 3500, "ceilingPrice": 3500, "ceilingQty": 1, "floorQty": 2},
    "keywords": "inventory referencing", "auto": False, "active": True,
})

# ---- Quote boilerplate ----
q = wb["Quote"]
def block(start_label, stop_labels):
    out, on = [], False
    for r in range(55, 100):
        v = q.cell(r, 1).value
        if v is None:
            continue
        s = str(v).strip()
        if s == start_label:
            on = True
            continue
        if on and s in stop_labels:
            break
        if on:
            out.append(s)
    # join continuation lines (lines that start lowercase continue the previous one)
    merged = []
    for s in out:
        if merged and (s[:1].islower() or merged[-1].endswith(("subject", "be "))):
            merged[-1] = merged[-1].rstrip() + " " + s
        else:
            merged.append(s)
    return merged

settings = {
    "company": {
        "name": "PCI", "legalName": "WGJ Enterprises, Inc. dba PCI",
        "address": "975 W. 1st Street, Azusa, CA 91702",
        "phone": "(562) 218-0504", "fax": "(562) 218-0634", "license": "415490",
        "estimator": "Kenneth Ream", "estimatorEmail": "kream@lineuppci.com",
        "estimatorPhone": "(562) 218-0504 # 19", "unionNote": "Union Contractor.",
    },
    "boilerplate": {
        "inclusions": block("Inclusions:", ["Exclusions:"]),
        "exclusions": block("Exclusions:", ["General Conditions:"]),
        "generalConditions": [s for s in block("General Conditions:", ["Print", "Kenneth Ream"]) if not s.startswith("Addenda")],
    },
    "pricing": {"rpmOverage": 1.1, "lumpSumRoundTo": 100, "minimumMoveIn": 4500, "defaultRpmAdhesive": "bitumen"},
    "imagery": {"googleApiKey": "", "esriApiKey": "", "customLayers": []},
    "adminPin": "",
    "nextQuoteNumber": int(q["F6"].value) + 1,
    "quoteNumbering": {
        "mode": "perEstimator",
        "estimators": [
            {"initials": i, "prefix": p, "digits": d, "name": "", "email": "", "phone": "", "signature": False,
             "next": int(p + "0" * (d - 2) + "1")}
            for i, p, d in [("JV", "1", 5), ("FV", "2", 5), ("EG", "3", 6), ("GJ", "4", 5), ("KR", "5", 5), ("CA", "6", 5)]
        ],
    },
}

for e in settings["quoteNumbering"]["estimators"]:
    if e["initials"] == "KR":
        e.update(name="Kenneth Ream", email="kream@lineuppci.com", phone="(562) 218-0504 # 19", signature=True,
                 next=int(q["F6"].value) + 1)
json.dump({"items": items, "settings": settings}, open(out, "w"), indent=1)
print(len(items), "items;", sum(i["active"] for i in items), "priced")
print(json.dumps(settings["boilerplate"], indent=1))
