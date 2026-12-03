"""Tests for build_generic.py on tiny made-up FoodData Central zips (same file names and columns)."""
import gzip
import os
import sys
import zipfile

sys.path.insert(0, os.path.dirname(__file__))
import build_generic  # noqa: E402


def csv_text(header, rows):
    out = [",".join(f'"{h}"' for h in header)]
    out += [",".join('"' + v.replace('"', '""') + '"' for v in row) for row in rows]
    return "\n".join(out) + "\n"


def write_zip(path, folder, files):
    with zipfile.ZipFile(path, "w") as z:
        for name, (header, rows) in files.items():
            z.writestr(f"{folder}/{name}", csv_text(header, rows))
    return path


def make_sr(tmp):
    return write_zip(tmp / "sr.zip", "FoodData_Central_sr_legacy_food_csv_2018-04", {
        "food_category.csv": (["id", "code", "description"], [
            ["9", "0900", "Fruits and Fruit Juices"], ["11", "1100", "Vegetables and Vegetable Products"],
            ["13", "1300", "Beef Products"], ["20", "2000", "Cereal Grains and Pasta"],
        ]),
        "sr_legacy_food.csv": (["fdc_id", "NDB_number"], [["100", "9003"], ["101", "11282"], ["102", "13317"], ["103", "20045"]]),
        "food.csv": (["fdc_id", "data_type", "description", "food_category_id", "publication_date"], [
            ["100", "sr_legacy_food", "Apples, raw, with skin", "9", "2019"],
            ["101", "sr_legacy_food", "Onions, raw", "11", "2019"],
            ["102", "sr_legacy_food", "Beef, ground, patties | cooked", "13", "2019"],
            ["103", "sr_legacy_food", "Rice, white, cooked", "20", "2019"],
        ]),
        "food_nutrient.csv": (["id", "fdc_id", "nutrient_id", "amount"], [
            ["1", "100", "1012", "5.9"], ["2", "100", "1011", "2.43"], ["3", "101", "1012", "1.29"], ["4", "101", "1003", "1.1"],
        ]),
        "measure_unit.csv": (["id", "name"], [["1000", "cup"], ["9999", "undetermined"]]),
        "food_portion.csv": (["id", "fdc_id", "seq_num", "amount", "measure_unit_id", "portion_description", "modifier", "gram_weight"], [
            ["1", "100", "1", "1", "1000", "", "chopped", "125"],
            ["2", "100", "2", "1", "9999", "", "medium (3\" dia)", "182"],
            ["3", "101", "1", "0", "1000", "", "", "0"],
        ]),
    })


def make_foundation(tmp):
    return write_zip(tmp / "foundation.zip", "FoodData_Central_foundation_food_csv_2026-04-30", {
        "food_category.csv": (["id", "code", "description"], [["11", "1100", "Vegetables and Vegetable Products"]]),
        "foundation_food.csv": (["fdc_id", "NDB_number"], [["200", "11282"], ["201", "11999"]]),
        "food.csv": (["fdc_id", "data_type", "description", "food_category_id", "publication_date"], [
            ["200", "foundation_food", "Onions, yellow, raw", "11", "2020"],
            ["201", "foundation_food", "Kale, raw", "11", "2020"],
        ]),
        "food_nutrient.csv": (["id", "fdc_id", "nutrient_id", "amount"], [
            ["1", "200", "1011", "1.97"], ["2", "201", "1012", "0.4"], ["3", "201", "1011", "0.5"],
        ]),
    })


def make_survey(tmp):
    return write_zip(tmp / "survey.zip", "FoodData_Central_survey_food_csv_2024-10-31", {
        "wweia_food_category.csv": (["wweia_food_category", "wweia_food_category_description"], [
            ["2502", "Eggs and omelets"], ["6420", "Other vegetables and combinations"], ["9004", "Baby food: cereals"],
        ]),
        "survey_fndds_food.csv": (["fdc_id", "food_code", "wweia_category_number"], [
            ["1", "75117020", "6420"], ["2", "75143000", "6420"], ["3", "57201000", "9004"], ["4", "75100000", "6420"],
            ["5", "72118200", "6420"], ["6", "21500100", "6420"],
        ]),
        "food.csv": (["fdc_id", "data_type", "description", "food_category_id", "publication_date"], [
            ["1", "survey_fndds_food", "Onion, raw", "", "2024"],
            ["2", "survey_fndds_food", "Onions and apples, NS as to form", "", "2024"],
            ["3", "survey_fndds_food", "Baby cereal", "", "2024"],
            ["4", "survey_fndds_food", "Onion, NFS", "", "2024"],
            ["5", "survey_fndds_food", "Kale, raw", "", "2024"],
            ["6", "survey_fndds_food", "Beef patty", "", "2024"],
        ]),
        "input_food.csv": (["id", "fdc_id", "fdc_id_of_input_food", "seq_num", "amount", "sr_code", "sr_description", "unit", "portion_code", "portion_description", "gram_weight", "retention_code"], [
            ["1", "1", "", "1", "1", "11282", "Onions, raw", "", "", "", "100", ""],
            # A recipe made of another FNDDS food (flattened) plus an SR food and an added vitamin (dropped).
            ["2", "2", "", "1", "1", "75117020", "Onion, raw", "", "", "", "30", ""],
            ["3", "2", "", "2", "1", "9003", "Apples, raw, with skin", "", "", "", "70", ""],
            ["4", "2", "", "3", "1", "999", "Vitamin C, as ingredient", "", "", "", "1", ""],
            ["5", "3", "", "1", "1", "20045", "Rice, white, cooked", "", "", "", "100", ""],
            ["6", "4", "", "1", "1", "11282", "Onions, raw", "", "", "", "100", ""],
            ["7", "5", "", "1", "1", "11999", "Kale, raw", "", "", "", "100", ""],
            ["8", "6", "", "1", "1", "13317", "Beef, ground, patties", "", "", "", "100", ""],
        ]),
        "food_portion.csv": (["id", "fdc_id", "seq_num", "amount", "measure_unit_id", "portion_description", "modifier", "gram_weight"], [
            ["1", "1", "1", "", "", "1 cup, chopped", "", "160"],
            ["2", "1", "2", "", "", "Quantity not specified", "", "50"],
            ["3", "2", "1", "", "", "1 cup; packed=full", "", "150"],
        ]),
    })


def build(tmp):
    out = tmp / "usda.txt.gz"
    assert build_generic.main(["--out", str(out), "--survey", str(make_survey(tmp)), "--sr", str(make_sr(tmp)),
                               "--foundation", str(make_foundation(tmp))]) == 0
    return out, gzip.open(out, "rt", encoding="utf-8").read().splitlines()


def by_kind(lines, kind):
    return {ln.split("|")[1]: ln.split("|") for ln in lines if ln.startswith(kind + "|")}


def test_recipes_are_flattened_to_ingredients(tmp_path):
    _, lines = build(tmp_path)
    foods = by_kind(lines, "F")
    # Onions and apples: 30 g of the FNDDS food "Onion, raw" (itself 100% SR onion) + 70 g apple.
    assert foods["f75143000"][5] == "9003:70;11282:30"
    assert foods["f75117020"][5] == "11282:100"
    # Added vitamins aren't ingredients, and baby foods are left out.
    assert "999" not in by_kind(lines, "L")
    assert "f57201000" not in foods


def test_names_portions_and_categories(tmp_path):
    _, lines = build(tmp_path)
    foods = by_kind(lines, "F")
    # "NS as to ..." and "NFS" are dropped when the shorter name is still unique.
    assert foods["f75143000"][2] == "Onions and apples"
    assert foods["f75100000"][2] == "Onion"
    # "Quantity not specified" is skipped and labels can't break the format.
    assert foods["f75117020"][4] == "1 cup, chopped=160"
    assert foods["f75143000"][4] == "1 cup, packed-full=150"
    cats = by_kind(lines, "C")
    assert cats["w6420"][2] == "Other vegetables and combinations"
    assert foods["f75117020"][3] == "w6420"


def test_sr_foods_and_sugars(tmp_path):
    _, lines = build(tmp_path)
    leaves = by_kind(lines, "L")
    foods = by_kind(lines, "F")
    assert leaves["9003"][2:] == ["Apples, raw, with skin", "c9", "5.9", "2.43", ""]
    # SR's own measurements win; Foundation adds ingredients SR lacks (kept when a recipe uses them).
    assert leaves["11282"][2:] == ["Onions, raw", "c11", "1.29", "", ""]
    assert leaves["11999"][2:] == ["Kale, raw", "c11", "0.4", "0.5", ""]
    # Beef cuts aren't searchable foods but stay usable as ingredients; "|" can't break a line.
    assert "s13317" not in foods
    assert leaves["13317"][2] == "Beef, ground, patties / cooked"
    # SR foods are their own single ingredient, with portions per one unit.
    assert foods["s9003"][2] == "" and foods["s9003"][5] == ""
    assert foods["s9003"][4] == "1 cup chopped=125;1 medium (3\" dia)=182"


def test_output_is_reproducible(tmp_path):
    out, _ = build(tmp_path)
    first = out.read_bytes()
    out2, _ = build(tmp_path)
    assert out2.read_bytes() == first


def test_fmt():
    assert build_generic.fmt(12.0) == "12"
    assert build_generic.fmt(0.456) == "0.46"
    assert build_generic.fmt(-0.001) == "0"
