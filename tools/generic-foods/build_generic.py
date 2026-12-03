#!/usr/bin/env python3
"""Build Pickless's generic food list from USDA FoodData Central (public domain, CC0 1.0).

Three USDA datasets go in:
  * FNDDS (survey foods): ~5,400 foods "as eaten" in the US, each with a recipe of ingredients and
    gram weights. Recipes can use other FNDDS foods as ingredients; they are flattened here.
  * SR Legacy: ~7,800 single foods and ingredients, some with measured fructose, glucose and lactose.
  * Foundation Foods: newer analyses of common ingredients (fills in sugars SR Legacy lacks).

One gzipped text file comes out (core/src/main/resources/pickless/usda.txt.gz), read by the app's
GenericFoods. Its lines, fields separated by "|":

  C|<key>|<category name>                         a category (w<WWEIA number> or c<SR food group id>)
  L|<code>|<description>|<category key>|<fructose>|<glucose>|<lactose>
                                                   an ingredient (SR Legacy / Foundation code); sugars in
                                                   grams per 100 g, empty when not measured
  F|<id>|<name>|<category key>|<portions>|<recipe>
                                                   a food: f<FNDDS food code> or s<SR code>. portions are
                                                   "label=grams;..."; recipe is "code:grams;..." per 100 g
                                                   of the food (empty for an SR food: it is its own
                                                   ingredient). An empty name means the ingredient's.

Pickless turns the recipe into a FODMAP estimate on the phone (core GenericFoods), from its own
knowledge base of FODMAP thresholds plus the measured sugars. No FODMAP numbers come from USDA.

Usage: build_generic.py --out core/src/main/resources/pickless/usda.txt.gz [--survey ZIP] [--sr ZIP] [--foundation ZIP]
Without the zip options it downloads the pinned releases below and checks their SHA-256.
"""
import argparse
import collections
import csv
import gzip
import hashlib
import io
import os
import re
import shutil
import sys
import tempfile
import urllib.request
import zipfile

FDC = "https://fdc.nal.usda.gov/fdc-datasets/"
# Pinned so a rebuild gives the same file. Update all three together when USDA publishes new data.
DATASETS = {
    "survey": ("FoodData_Central_survey_food_csv_2024-10-31.zip", "5ccc25ec2777a8982fbb61378a42f415316173eb11e48c9a8ba4cb19f5a4f29c"),
    "sr": ("FoodData_Central_sr_legacy_food_csv_2018-04.zip", "b80817294b8850530aaedf2e515c02593b1824f763a0ff356e5c2081643e6fd0"),
    "foundation": ("FoodData_Central_foundation_food_csv_2026-04-30.zip", "70457ee9d9342f43bda2010318c85f04210c689fdeb9cd2da4c513b0e8dbc655"),
}

FRUCTOSE, GLUCOSE, LACTOSE = "1012", "1011", "1013"
SUGARS = (FRUCTOSE, GLUCOSE, LACTOSE)

# SR Legacy food groups left out as stand-alone foods (FNDDS has these as eaten, and raw cuts of
# meat are FODMAP-free noise in search). They can still be recipe ingredients.
SKIP_SR_GROUPS = {
    "Beef Products", "Pork Products", "Lamb, Veal, and Game Products", "Poultry Products",
    "Baby Foods", "American Indian/Alaska Native Foods",
}
# WWEIA categories left out: baby foods, formula, human milk.
SKIP_WWEIA = set(range(9002, 9605))
# Recipe "ingredients" that are only added nutrients.
NUTRIENT_ONLY = re.compile(r"^(vitamin|calcium|iron|folic acid|fiber, total dietary)\b.*\bas ingredient$|^vitamin b composite", re.I)
MAX_PORTIONS = 6

csv.field_size_limit(10 * 1024 * 1024)


# ---------------------------------------------------------------- reading

def open_csv(zf, name):
    """Rows of a CSV inside a FoodData Central zip, found by file name in any folder."""
    matches = [n for n in zf.namelist() if n.rsplit("/", 1)[-1] == name]
    if not matches:
        raise SystemExit(f"{name} is missing from {zf.filename}")
    return csv.DictReader(io.TextIOWrapper(zf.open(matches[0]), encoding="utf-8", newline=""))


def number(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def fmt(x):
    """Short decimal: 12.0 -> 12, 0.456 -> 0.46, 1.25 -> 1.25."""
    s = f"{x:.2f}".rstrip("0").rstrip(".")
    return s if s not in ("", "-0") else "0"


def clean(text):
    return re.sub(r"\s+", " ", (text or "").replace("|", "/")).strip()


def clean_label(text):
    """Portion labels sit inside "label=grams;..." so they can't hold ; or = either."""
    return clean(text).replace(";", ",").replace("=", "-")


def nutrients(zf, keep_ids):
    out = collections.defaultdict(dict)
    for r in open_csv(zf, "food_nutrient.csv"):
        fid = r["fdc_id"]
        if r["nutrient_id"] in SUGARS and (keep_ids is None or fid in keep_ids):
            v = number(r["amount"])
            if v is not None:
                out[fid][r["nutrient_id"]] = v
    return out


def sr_portions(zf, units):
    out = collections.defaultdict(list)
    for r in open_csv(zf, "food_portion.csv"):
        g = number(r["gram_weight"])
        if not g or g <= 0:
            continue
        amount = number(r["amount"]) or 1.0
        unit = units.get(r["measure_unit_id"], "")
        unit = "" if unit in ("undetermined", "") else unit
        label = " ".join(x for x in (fmt(amount), unit, r.get("modifier") or r.get("portion_description") or "") if x)
        out[r["fdc_id"]].append((int(number(r["seq_num"]) or 0), clean_label(label), g))
    return out


# ---------------------------------------------------------------- building

class Builder:
    def __init__(self, survey, sr, foundation):
        self.survey, self.sr, self.foundation = survey, sr, foundation
        self.categories = {}        # key -> name
        self.leaves = {}            # code -> [description, category key, {nutrient: grams}]
        self.foods = []             # (id, name, category key, portions, recipe)

    def build(self):
        self.load_sr()
        self.load_foundation()
        self.load_survey()
        return self

    def load_sr(self):
        zf = self.sr
        for r in open_csv(zf, "food_category.csv"):
            self.categories["c" + r["id"]] = clean(r["description"])
        ndb = {r["fdc_id"]: r["NDB_number"] for r in open_csv(zf, "sr_legacy_food.csv")}
        sugars = nutrients(zf, None)
        units = {r["id"]: r["name"] for r in open_csv(zf, "measure_unit.csv")}
        portions = sr_portions(zf, units)
        self.sr_foods = []
        for r in open_csv(zf, "food.csv"):
            code = ndb.get(r["fdc_id"])
            if not code:
                continue
            cat = "c" + r["food_category_id"]
            self.leaves[code] = [clean(r["description"]), cat, sugars.get(r["fdc_id"], {})]
            if self.categories.get(cat) not in SKIP_SR_GROUPS:
                ps = sorted(portions.get(r["fdc_id"], []))
                self.sr_foods.append((code, cat, [(label, g) for _, label, g in ps]))

    def load_foundation(self):
        zf = self.foundation
        cats = {r["id"]: clean(r["description"]) for r in open_csv(zf, "food_category.csv")}
        ndb = {r["fdc_id"]: r["NDB_number"] for r in open_csv(zf, "foundation_food.csv")}
        sugars = nutrients(zf, set(ndb))
        for r in open_csv(zf, "food.csv"):
            code = ndb.get(r["fdc_id"])
            if not code:
                continue
            measured = sugars.get(r["fdc_id"], {})
            if code in self.leaves:
                leaf = self.leaves[code]
                if not leaf[2] and measured:
                    leaf[2] = measured
            else:
                # Foundation groups share SR's names; reuse SR's key when the name matches.
                name = cats.get(r["food_category_id"], "")
                key = next((k for k, v in self.categories.items() if v == name), None)
                if key is None:
                    key = "c" + r["food_category_id"]
                    self.categories.setdefault(key, name)
                self.leaves[code] = [clean(r["description"]), key, measured]

    def load_survey(self):
        zf = self.survey
        for r in open_csv(zf, "wweia_food_category.csv"):
            self.categories["w" + r["wweia_food_category"]] = clean(r["wweia_food_category_description"])
        code_of = {}
        wweia = {}
        for r in open_csv(zf, "survey_fndds_food.csv"):
            code_of[r["fdc_id"]] = r["food_code"]
            wweia[r["food_code"]] = r["wweia_category_number"]
        names = {}
        for r in open_csv(zf, "food.csv"):
            if r["fdc_id"] in code_of:
                names[code_of[r["fdc_id"]]] = clean(r["description"])
        self.recipes = collections.defaultdict(list)
        for r in open_csv(zf, "input_food.csv"):
            food = code_of.get(r["fdc_id"])
            g = number(r["gram_weight"])
            code = (r["sr_code"] or "").strip()
            if not food or not code or not g or g <= 0:
                continue
            desc = clean(re.sub(r"^(REDUCED|LOW) SODIUM:\s*", "", r["sr_description"] or ""))
            if NUTRIENT_ONLY.search(desc):
                continue
            if code not in names and code not in self.leaves:
                self.leaves[code] = [desc, "", {}]
            self.recipes[food].append((code, g))
        portions = collections.defaultdict(list)
        for r in open_csv(zf, "food_portion.csv"):
            food = code_of.get(r["fdc_id"])
            g = number(r["gram_weight"])
            label = clean_label(r["portion_description"])
            if not food or not g or g <= 0 or label.lower().startswith("quantity not specified"):
                continue
            portions[food].append((int(number(r["seq_num"]) or 0), label, g))
        self.fndds_names = names
        display = display_names(names)
        used = set()
        for food in sorted(names, key=int):
            if int(wweia.get(food) or 0) in SKIP_WWEIA or not self.recipes.get(food):
                continue
            recipe = self.flatten(food)
            if not recipe:
                continue
            used.update(recipe)
            ps = [(label, g) for _, label, g in sorted(portions.get(food, []))]
            self.foods.append(("f" + food, display[food], "w" + wweia.get(food, "9999"), ps, recipe))
        for code, cat, ps in self.sr_foods:
            used.add(code)
            self.foods.append(("s" + code, "", cat, ps, {}))
        self.leaves = {k: v for k, v in self.leaves.items() if k in used}

    def flatten(self, food, depth=0, seen=()):
        """Leaf ingredient -> grams per 100 g of the food, following FNDDS foods used as ingredients."""
        parts = self.recipes.get(food, [])
        total = sum(g for _, g in parts)
        out = collections.defaultdict(float)
        if total <= 0 or depth > 10:
            return out
        for code, g in parts:
            share = g / total
            if code in self.fndds_names and code != food and code not in seen:
                for leaf, grams in self.flatten(code, depth + 1, seen + (food,)).items():
                    out[leaf] += share * grams
            elif code in self.leaves:
                out[code] += share * 100.0
        return out

    # ------------------------------------------------------------ writing

    def lines(self):
        yield "# Pickless generic foods, built by tools/generic-foods/build_generic.py. Do not edit by hand."
        yield "# Source: U.S. Department of Agriculture, Agricultural Research Service. FoodData Central."
        yield "# fdc.nal.usda.gov. Public domain (CC0 1.0). Datasets: " + ", ".join(v[0] for v in DATASETS.values())
        yield "# FODMAP estimates are Pickless's own, made on the phone from these recipes; USDA publishes none."
        used_cats = {f[2] for f in self.foods} | {v[1] for v in self.leaves.values() if v[1]}
        for key in sorted(used_cats):
            yield f"C|{key}|{self.categories.get(key, '')}"
        for code in sorted(self.leaves, key=lambda c: (len(c), c)):
            desc, cat, s = self.leaves[code]
            yield "|".join(["L", code, desc, cat] + [fmt(s[n]) if n in s else "" for n in SUGARS])
        for fid, name, cat, portions, recipe in self.foods:
            ps = ";".join(f"{label}={fmt(g)}" for label, g in portions[:MAX_PORTIONS])
            parts = sorted(((c, g) for c, g in recipe.items() if g >= 0.005), key=lambda x: -x[1])
            rs = ";".join(f"{c}:{fmt(g)}" for c, g in parts)
            yield f"F|{fid}|{name}|{cat}|{ps}|{rs}"

    def write(self, out):
        tmp = out + ".tmp"
        # mtime=0 keeps the gzip bytes identical for identical content.
        with open(tmp, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0, filename="") as gz:
            for line in self.lines():
                gz.write((line + "\n").encode("utf-8"))
        os.replace(tmp, out)


def display_names(names):
    """Drop FNDDS's "not further specified" noise where that doesn't make two foods look the same."""
    def tidy(n):
        n = re.sub(r",\s*NS as to [^,]*", "", n)
        n = re.sub(r",\s*NFS\b", "", n)
        n = re.sub(r"\s+NFS$", "", n)
        return n.strip(" ,")
    tidied = {k: tidy(v) for k, v in names.items()}
    counts = collections.Counter(tidied.values())
    originals = set(names.values())
    return {k: (t if counts[t] == 1 and (t == names[k] or t not in originals) else names[k]) for k, t in tidied.items()}


# ---------------------------------------------------------------- main

def fetch(name, sha, folder):
    path = os.path.join(folder, name)
    if not os.path.exists(path):
        with urllib.request.urlopen(FDC + name, timeout=300) as r, open(path + ".part", "wb") as f:
            shutil.copyfileobj(r, f, 1024 * 1024)
        os.replace(path + ".part", path)
    got = hashlib.sha256(open(path, "rb").read()).hexdigest()
    if got != sha:
        raise SystemExit(f"{name}: SHA-256 {got} doesn't match the pinned {sha}")
    return path


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--survey")
    ap.add_argument("--sr")
    ap.add_argument("--foundation")
    ap.add_argument("--cache", help="folder for downloads (default: a temporary folder)")
    a = ap.parse_args(argv)
    folder = a.cache or tempfile.mkdtemp(prefix="fdc-")
    paths = {k: getattr(a, k) or fetch(*DATASETS[k], folder) for k in DATASETS}
    with zipfile.ZipFile(paths["survey"]) as s, zipfile.ZipFile(paths["sr"]) as r, zipfile.ZipFile(paths["foundation"]) as f:
        b = Builder(s, r, f).build()
    b.write(a.out)
    fndds = sum(1 for x in b.foods if x[0].startswith("f"))
    print(f"wrote {a.out}: {fndds} FNDDS foods, {len(b.foods) - fndds} SR foods, {len(b.leaves)} ingredients, "
          f"{os.path.getsize(a.out) // 1024} KB")
    return 0


if __name__ == "__main__":
    sys.exit(main())
