"""Ontology v1 tests: the CSV loads, and safety-critical mappings stay put."""
import tempfile
import unittest
from pathlib import Path

from src.ontology import Ontology
from src.parser import parse

ONTO = Ontology()
HEADER = "key,aliases,en,kind,allergens,animal,pork,alcohol,vegetarian,vegan,halal,confidence,note\n"


def entry(raw):
    found = ONTO.resolve(parse(raw)[0])
    return found[0] if found else None


class CriticalMappings(unittest.TestCase):
    def test_pork_is_prohibited(self):
        for raw in ("돼지고기", "돈육", "라드", "돼지고기(국산)"):
            e = entry(raw)
            self.assertEqual((e.pork, e.halal, e.vegetarian), ("yes", "prohibited", "no"), raw)

    def test_gelatin_is_never_vegetarian_and_source_stays_open(self):
        e = entry("젤라틴")
        self.assertEqual((e.vegetarian, e.animal, e.pork), ("no", "source_dependent", "possible"))

    def test_ethanol(self):
        self.assertEqual(entry("주정").alcohol, "yes")
        self.assertEqual(entry("발효주정").alcohol, "yes")

    def test_ethanol_inside_a_note_is_found(self):
        keys = [e.key for e in ONTO.resolve(parse("합성착향료(Ethanol)")[0])]
        self.assertEqual(keys, ["합성향료", "주정"])

    def test_opaque_compounds_are_not_cleared(self):
        for raw in ("복합조미식품", "소스", "기타가공품", "혼합제제", "합성향료", "천연향료"):
            e = entry(raw)
            self.assertNotEqual(e.halal, "none_known", raw)
            self.assertIn(e.vegetarian, {"uncertain", "likely"}, raw)

    def test_no_entry_claims_halal(self):
        self.assertTrue(all(e.halal in {"none_known", "doubtful", "prohibited"} for e in ONTO.entries))

    def test_allergens(self):
        self.assertIn("wheat", entry("밀가루(밀:미국산)").allergens)
        self.assertIn("soy", entry("대두유").allergens)
        self.assertIn("milk", entry("탈지분유").allergens)
        self.assertIn("egg", entry("전란액").allergens)

    def test_alternatives_resolve(self):
        self.assertEqual(entry("유채유 또는 카놀라유").key, "유채유")

    def test_unknown_stays_unknown(self):
        self.assertIsNone(entry("존재하지않는원료"))


class Validation(unittest.TestCase):
    def _load(self, body):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "o.csv"
            p.write_text(HEADER + body, encoding="utf-8")
            return Ontology(p)

    def test_bad_vocabulary_is_rejected(self):
        with self.assertRaises(ValueError):
            self._load("물,,water,ingredient,,no,no,no,yes,yes,halal,high,\n")

    def test_unknown_allergen_is_rejected(self):
        with self.assertRaises(ValueError):
            self._load("물,,water,ingredient,gluten,no,no,no,yes,yes,none_known,high,\n")

    def test_duplicate_alias_is_rejected(self):
        with self.assertRaises(ValueError):
            self._load("물,정제수,water,ingredient,,no,no,no,yes,yes,none_known,high,\n"
                       "정제수,,water,ingredient,,no,no,no,yes,yes,none_known,high,\n")


if __name__ == "__main__":
    unittest.main()
