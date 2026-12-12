"""Builds maps.js: areas -> zones (Zodiac Age treasure + enemies + map picture) and enemy -> zones.

Sources (scraped, see README):
  wiki_areas.json  Final Fantasy Wiki (CC-BY-SA): per-area treasure tables ("Zodiac" tables) and
                   enemy infobox locations ("Area (Zone, Zone)").
  steam_maps.json  "Maps and Chests Guide" by Tirpitz721 on Steam: zone list + one map picture per zone.
"""
import json, re, pathlib
here = pathlib.Path(__file__).parent
W = json.loads((here / "wiki_areas.json").read_text(encoding="utf-8"))
STEAM = json.loads((here / "steam_maps.json").read_text(encoding="utf-8"))

# canonical area -> wiki page name(s), Steam section title(s), names used in enemy locations
AREAS = [
    ("Ancient City of Giruvegan", ["Giruvegan"], ["Ancient City of Giruvegan"], ["Giruvegan"]),
    ("Archades", ["Archades"], ["Imperial City of Archades"], []),
    ("Balfonheim Port", ["Balfonheim Port"], ["Balfonheim Port"], []),
    ("Barheim Passage", ["Barheim Passage"], ["Barheim Passage"], []),
    ("Bhujerba", [], ["Bhujerba"], []),
    ("Cerobi Steppe", ["Cerobi Steppe"], ["Cerobi Steppe"], []),
    ("Dalmasca Estersand", ["Dalmasca Estersand"], ["Dalmasca Estersands"], []),
    ("Dalmasca Westersand", ["Dalmasca Westersand"], ["Dalmasca Westersand"], []),
    ("Draklor Laboratory", ["Draklor Laboratory"], [], []),
    ("Dreadnought Leviathan", ["Dreadnought Leviathan"], ["Dreadnought Leviathan"], []),
    ("Eruyt Village", ["Eruyt Village"], ["Eruyt Village"], []),
    ("The Feywood", ["Feywood"], ["The Feywood"], ["Feywood", "the Feywood"]),
    ("Garamsythe Waterway", ["Garamsythe Waterway"], ["Garamsythe Waterway"], []),
    ("Giza Plains (Dry)", ["Giza Plains#1"], ["Giza Plains - Dry"], ["Giza Plains - The Dry", "Giza Plains"]),
    ("Giza Plains (Rains)", ["Giza Plains#2"], ["Giza Plains - Rains"], ["Giza Plains - The Rains", "Giza Plains"]),
    ("Golmore Jungle", ["Golmore Jungle"], ["Golmore Jungle"], []),
    ("The Great Crystal", ["Great Crystal"], ["The Great Crystal"], ["Great Crystal", "Great Crystal -"]),
    ("Henne Mines", ["Henne Mines"], ["Henne Mines"], []),
    ("Jahara", ["Jahara"], ["Jahara, Land of the Garif"], []),
    ("Lhusu Mines", ["Lhusu Mines"], ["Lhusu Mines"], []),
    ("Light Cruiser Shiva", ["Light Cruiser Shiva"], [], []),
    ("Lowtown", ["Lowtown"], ["Lowtown"], []),
    ("Mosphoran Highwaste", ["Mosphoran Highwaste"], ["Mosphoran Highwaste"], []),
    ("Mt Bur-Omisace", ["Mt Bur-Omisace"], ["Mt. Bur-Omisace"], []),
    ("Nabreus Deadlands", ["Nabreus Deadlands"], ["Nabreus Dreadlands"], []),
    ("Nalbina Dungeons", ["Nalbina Dungeons"], ["Nalbina Dungeons"], []),
    ("Nalbina Fortress", ["Nalbina Fortress"], ["Nalbina Fortress - Rek's Tutorial"], []),
    ("Nalbina Town", [], ["Nalbina Town"], []),
    ("Nam-Yensa Sandsea", ["Nam-Yensa Sandsea"], ["Nam-Yensa Sandsea"], []),
    ("Necrohol of Nabudis", ["Necrohol of Nabudis"], ["Necrohol of Nabudis"], []),
    ("Ogir-Yensa Sandsea", ["Ogir-Yensa Sandsea"], ["Ogir-Yensa Sandsea"], []),
    ("Old Archades", ["Old Archades"], ["Old Archades"], []),
    ("Ozmone Plain", ["Ozmone Plain"], ["Ozmone Plain"], []),
    ("Paramina Rift", ["Paramina Rift"], ["Paramina Rift"], []),
    ("Pharos at Ridorana", ["Pharos"], ["The Pharos at Ridorana First Ascent", "The Pharos at Ridorana Second Ascent",
                                       "The Pharos at Ridorana Third Ascent"],
     ["Pharos", "Pharos - First Ascent", "Pharos - Second Ascent", "Pharos - Third Ascent"]),
    ("Pharos – Subterra", ["Subterra"], ["The Pharos at Ridorana Subterra"], ["Subterra", "Subterra -"]),
    ("Phon Coast", ["Phon Coast"], ["Phon Coast"], []),
    ("Rabanastre", [], ["Royal City of Rabanastre"], []),
    ("Ridorana Cataract", ["Ridorana Cataract"], ["Ridoran Cataract"], []),
    ("Royal Palace of Rabanastre", ["Royal Palace of Rabanastre"], ["Royal Palace"], []),
    ("The Salikawood", ["Salikawood"], ["The Salikawood"], ["Salikawood"]),
    ("Sky Fortress Bahamut", ["Sky Fortress Bahamut"], [], []),
    ("Skyferry", [], ["Skyferry"], ["Skyferry - Air Deck"]),
    ("Sochen Cave Palace", ["Sochen Cave Palace"], ["Sochen Cave Palace"], []),
    ("Stilshrine of Miriam", ["Stilshrine of Miriam"], ["Stilshrine of Miriam"], []),
    ("Tchita Uplands", ["Tchita Uplands"], ["Tchita Uplands"], []),
    ("Tomb of Raithwall", ["Tomb of Raithwall"], ["The Tomb of Raithwall"], []),
    ("Zertinan Caverns", ["Zertinan Caverns"], ["Zertinan Caverns"], []),
]

def zkey(s):
    s = s.lower().replace("(water is not drained)", "flooded").replace("(water is drained)", "drained")
    s = re.sub(r"\(fenrir fight only\)", "", s)
    s = re.sub(r"^(the|those|they)\s+", "", s.strip())
    s = re.sub(r"^gizas?\s*", "", s)
    return re.sub(r"[^a-z0-9]", "", s)

wiki_by = {a["n"]: a for a in W["areas"]}
def wiki_zones(name):
    """Giza Plains' page lists the dry season, then the rainy season: split at the first repeated zone."""
    base, _, part = name.partition("#")
    a = wiki_by.get(base)
    if not a: return [], []
    zs = a["zones"]
    if part:
        seen, cut = set(), len(zs)
        for i, z in enumerate(zs):
            if z["z"] in seen: cut = i; break
            seen.add(z["z"])
        zs = zs[:cut] if part == "1" else zs[cut:]
    return zs, a["enemies"]

steam_by = {s["title"]: s for s in STEAM}
out, alias = [], {}
for i, (name, wikis, steams, locs) in enumerate(AREAS):
    area = {"n": name, "steam": [], "zones": [], "en": [], "gal": []}
    zidx = {}
    def zone(zname):
        k = zkey(zname)
        if k not in zidx:
            zidx[k] = len(area["zones"]); area["zones"].append({"n": zname, "img": "", "ch": [], "en": []})
        return area["zones"][zidx[k]]
    for t in steams:
        s = steam_by[t]
        area["steam"].append([t, s["id"]])
        one_to_one = len(s["imgs"]) == len(s["zones"])
        if not one_to_one: area["gal"] += s["imgs"]             # can't tell which picture is which zone
        for num, zn in s["zones"]:
            z = zone(re.sub(r"\s*\((Fenrir Fight only)\)", "", zn))
            if one_to_one and not z["img"]: z["img"] = s["imgs"][num - 1] if num - 1 < len(s["imgs"]) else ""
    for w in wikis:
        zs, enemies = wiki_zones(w)
        for z in zs:
            zz = zone(z["z"])
            zz["ch"] = [[c["c"], c["sp"], c["gp"], c["g"], c["it"], c["da"]] for c in z["chests"]]
        area["en"] += [e for e in enemies if e not in area["en"]]
    out.append(area)
    for a in [name] + locs + [w.split("#")[0] for w in wikis]:
        alias.setdefault(a.lower(), []).append(i)

def find_zone(ai, zname):
    k = zkey(zname)
    zs = out[ai]["zones"]
    for j, z in enumerate(zs):
        if zkey(z["n"]) == k: return j
    for j, z in enumerate(zs):                      # "No. 10 Channel" -> "No. 10 Channel (Flooded)"
        if zkey(z["n"]).startswith(k) or k.startswith(zkey(z["n"])): return j
    return None

def split_top(s, seps):
    """Split on separators that are not inside parentheses."""
    out, depth, cur = [], 0, ""
    for ch in s:
        depth += ch == "("; depth -= ch == ")"
        if ch in seps and depth <= 0: out.append(cur); cur = ""
        else: cur += ch
    return [x.strip() for x in out + [cur] if x.strip()]

def area_of(a):
    a = a.strip().rstrip(" -").strip()
    if "/" in a: a, z = a.split("/", 1); return area_of_z(a, [z])
    return area_of_z(a, [])
def area_of_z(a, zs):
    a = a.strip()
    if a.lower() in alias: return a.lower(), zs
    hit = next((k for k in sorted(alias, key=len, reverse=True) if a.lower().startswith(k + " ")), None)
    if hit: return hit, [a[len(hit):].strip(" -")] + zs        # "Garamsythe Waterway No. 1 Cloaca"
    return None, zs

def clean_zone(z):
    z = re.sub(r"^.*\bat:\s*", "", z)                          # "Pedestals of the Night at: Penumbra - North"
    z = re.sub(r"^(First|Second|Third) Ascent\s*-\s*", "", z)
    z = re.sub(r"^(Gizas?|Giza's)\s+", "", z, flags=re.I)
    return z.replace(": ", " - ").strip(" ()")

def parse_loc(item, cur, locs, unplaced):
    """item: "Area", "Area (Zone, Zone, Other Area (Zone))", "Area/Zone" or a bare zone of `cur`."""
    item = item.strip()
    if not item or item.startswith("Trial Mode"): return cur
    m = re.match(r"^([^()]*?)\s*\((.*)\)\s*$", item)
    name, inner = (m.group(1), m.group(2)) if m else (item, None)
    key, zs = area_of(name)
    if key:
        ais = alias[key]
        subs = split_top(inner, ",") if inner is not None else []
        zones = [clean_zone(z) for z in zs]
        for z in subs:
            if "(" in z and area_of(re.sub(r"\s*\(.*$", "", z))[0]: parse_loc(z, key, locs, unplaced)
            else: zones.append(clean_zone(z))
        zones = [z for z in zones if z and z.lower() not in ("all areas", "etc", "")]
        for ai in ais:
            if not zones: locs.append([ai, -1])
            for zn in zones:
                j = find_zone(ai, zn)
                if j is None:
                    out[ai]["zones"].append({"n": zn, "img": "", "ch": [], "en": []}); j = len(out[ai]["zones"]) - 1
                locs.append([ai, j])
        return key
    elif cur:
        parse_loc(cur + " (" + item + ")", None, locs, unplaced)
        return cur
    unplaced.add(item)
    return cur

enemies, unplaced = {}, set()
for name, e in W["enemies"].items():
    locs = []
    last = None
    for part in split_top(e["loc"], ";,"):
        last = parse_loc(part, last, locs, unplaced)
    locs = [list(x) for x in dict.fromkeys(tuple(l) for l in locs)]
    if not locs: continue
    enemies[name] = {"p": e["page"], "l": locs, "rg": e["rg"] if e.get("rg") and e["rg"] != "N/A" else ""}
    for ai, j in locs:
        (out[ai]["zones"][j]["en"] if j >= 0 else out[ai]["en"]).append(name)
SPOILS = json.loads((here / "spoils.json").read_text(encoding="utf-8"))
for name, e in enemies.items():
    sp = SPOILS.get(e["p"])
    if sp: e["sp"] = {"s": sp["steal"], "d": sp["drop"], "p": sp["poach"]}
RARE_IN = json.loads((here / "raregame.json").read_text(encoding="utf-8"))
nk = lambda x: re.sub(r"[^a-z0-9]", "", x.lower())
EN_BY = {nk(k): k for k in enemies}
rare, runplaced = [], []
for r in RARE_IN:
    locs = []
    loc = r["loc"].replace("Bank of the Nebra", "Banks of the Nebra").replace("Pharos - Subterra - ", "Pharos - Subterra (").strip()
    loc = re.sub(r"^Pharos - Subterra \((.*)$", r"Subterra - \1", loc)
    for part in split_top(loc, ";"):                             # "Area - Zone, Zone"
        m = re.match(r"^(.*?)\s+-\s+(.*)$", part)
        parse_loc(f"{m.group(1)} ({m.group(2)})" if m else part, None, locs, set())
    locs = [list(x) for x in dict.fromkeys(tuple(l) for l in locs)]
    key = EN_BY.get(nk(r["n"]))
    if not locs and key: locs = enemies[key]["l"]
    if not locs: runplaced.append(r["n"])
    if key is None:                                               # not in the enemy list: add it
        key = r["n"]; enemies[key] = {"p": r["page"], "l": locs, "rg": ""}
        sp = SPOILS.get(r["page"])
        if sp: enemies[key]["sp"] = {"s": sp["steal"], "d": sp["drop"], "p": sp["poach"]}
    for ai, j in locs:
        lst = out[ai]["zones"][j]["en"] if j >= 0 else out[ai]["en"]
        if key not in lst: lst.append(key)
    rare.append({"num": r["num"], "n": key, "tro": r["tro"], "rk": r["rk"], "loc": r["loc"], "req": r["req"], "it": r["it"], "l": locs})
print("enemies with spoils:", sum(1 for e in enemies.values() if e.get("sp")), "of", len(enemies))
print("rare game:", len(rare), "trophy:", sum(1 for r in rare if r["tro"]), "unplaced:", runplaced)
for a in out:
    for z in a["zones"]: z["en"] = sorted(set(z["en"]))

js = "// Generated by data/build_maps.py. Treasure/enemy data: Final Fantasy Wiki (CC-BY-SA).\n"
js += "// Map pictures: \"Maps and Chests Guide\" by Tirpitz721 (Steam guide 1292596668), displayed from Steam, not copied.\n"
js += "window.AREAS = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n"
js += "window.ENEMIES = " + json.dumps(enemies, ensure_ascii=False, separators=(",", ":")) + ";\n"
js += "window.RARE = " + json.dumps(rare, ensure_ascii=False, separators=(",", ":")) + ";\n"
(here.parent / "maps.js").write_text(js, encoding="utf-8")
print(len(out), "areas,", sum(len(a["zones"]) for a in out), "zones,",
      sum(len(z["ch"]) for a in out for z in a["zones"]), "chests,", len(enemies), "enemies placed")
print("zones with map picture:", sum(1 for a in out for z in a["zones"] if z["img"]))
print("unplaced location names:", sorted(unplaced))
