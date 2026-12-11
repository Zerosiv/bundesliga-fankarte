"""Fan-Modell (Referenzimplementierung in Python, identisch zu web/model.js).

Anteil eines Vereins c in Gemeinde g:
    lokal(c, g)  = S_c^alpha / (d(c, g) + d0)^beta        (je Gemeinde auf 1 normiert)
    national(c)  = S_c^gamma / sum(S^gamma)
    anteil(c, g) = (1 - lam) * lokal + lam * national
Größe S_c = Zuschauer^(1-m) * Mitglieder^m. Mitglieder gelten als fehlend, wenn sie
unter 20 % des Zuschauerschnitts liegen (Werks-/Investorenvereine), dann S = Zuschauer.
Landkreis = nach Einwohnern gewichtetes Mittel seiner Gemeinden.
"""
import csv
import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
# Startwerte aus pipeline/calibrate.py (12/12 Grenzfälle), mittlere der passenden Kombinationen
DEFAULTS = {"alpha": 1.0, "beta": 1.5, "d0": 20.0, "m": 0.5, "lam": 0.15, "gamma": 2.0}
MIN_MEMBER_RATIO = 0.2


def load():
    clubs = list(csv.DictReader(open(ROOT / "data" / "clubs.csv", encoding="utf-8")))
    gem = list(csv.DictReader(open(ROOT / "data" / "gemeinden.csv", encoding="utf-8")))
    gem = [g for g in gem if float(g["EWZ"]) > 0]
    z = np.array([float(c["zuschauer_schnitt"]) for c in clubs])
    mem = np.array([float(c["mitglieder"] or 0) for c in clubs])
    mem = np.where(mem < MIN_MEMBER_RATIO * z, np.nan, mem)
    lat = np.radians([float(g["lat"]) for g in gem])[:, None]
    lon = np.radians([float(g["lon"]) for g in gem])[:, None]
    clat = np.radians([float(c["lat"]) for c in clubs])[None, :]
    clon = np.radians([float(c["lon"]) for c in clubs])[None, :]
    h = (np.sin((clat - lat) / 2) ** 2
         + np.cos(lat) * np.cos(clat) * np.sin((clon - lon) / 2) ** 2)
    dist = 2 * 6371 * np.arcsin(np.sqrt(h))
    ewz = np.array([float(g["EWZ"]) for g in gem])
    krs = np.array([g["KRS"] for g in gem])
    return {"clubs": clubs, "ids": [c["id"] for c in clubs], "z": z, "mem": mem,
            "dist": dist, "ewz": ewz, "krs": krs}


def size(data, m):
    z, mem = data["z"], data["mem"]
    s = np.where(np.isnan(mem), z, z ** (1 - m) * np.nan_to_num(mem, nan=1.0) ** m)
    return s / s.max()


def shares(data, p):
    s = size(data, p["m"])
    local = s[None, :] ** p["alpha"] / (data["dist"] + p["d0"]) ** p["beta"]
    local /= local.sum(axis=1, keepdims=True)
    nat = s ** p["gamma"]
    nat /= nat.sum()
    return (1 - p["lam"]) * local + p["lam"] * nat[None, :]


def region_share(data, sh, prefixes, exclude=()):
    mask = np.array([any(k.startswith(x) for x in prefixes) and k not in exclude for k in data["krs"]])
    w = data["ewz"][mask]
    return (sh[mask] * w[:, None]).sum(axis=0) / w.sum()


def check_cases(data, sh, cases):
    results = []
    for f in cases:
        r = region_share(data, sh, f["regionen"], f.get("ohne", []))
        order = np.argsort(-r)
        top = [data["ids"][i] for i in order[:3]]
        exp = f["erwartet"]
        if f["typ"] == "dominant":
            ok = top[0] == exp[0] and (not f.get("zweiter") or top[1] == exp[1])
        else:
            gap = 100 * (r[order[0]] - r[order[1]])
            ok = all(e in top for e in exp) and gap <= f.get("max_abstand", 15)
        results.append({"nr": f["nr"], "name": f["name"], "ok": bool(ok),
                        "top": [(data["ids"][i], round(100 * r[i], 1)) for i in order[:3]]})
    return results


def kreis_dominance(data, sh):
    out = {}
    for k in np.unique(data["krs"]):
        mask = data["krs"] == k
        w = data["ewz"][mask]
        r = (sh[mask] * w[:, None]).sum(axis=0) / w.sum()
        out[k] = data["ids"][int(np.argmax(r))]
    return out


if __name__ == "__main__":
    d = load()
    cases = json.load(open(ROOT / "data" / "grenzfaelle.json", encoding="utf-8"))["faelle"]
    res = check_cases(d, shares(d, DEFAULTS), cases)
    for r in res:
        print("✓" if r["ok"] else "✗", r["nr"], r["name"], r["top"])
    print(sum(r["ok"] for r in res), "/", len(res))
