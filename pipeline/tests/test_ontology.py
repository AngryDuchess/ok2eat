"""Ontology v1 tests: the CSV loads, and safety-critical mappings stay put."""
import tempfile
import unittest
from pathlib import Path

from src.ontology import Ontology
from src.parser import parse

ONTO = Ontology()
HEADER = "key,aliases,en,kind,allergens,animal,pork,alcohol,vegetarian,vegan,halal,confidence,note\n"


def resolution(raw):
    found = ONTO.resolve(parse(raw)[0])
    return found[0] if found else None


def entry(raw):
    r = resolution(raw)
    return r.entry if r else None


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
        keys = [r.entry.key for r in ONTO.resolve(parse("합성착향료(Ethanol)")[0])]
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


class AffixStripping(unittest.TestCase):
    def test_handoff_examples(self):
        for raw, key in [("냉동다진마늘", "마늘"), ("청양고춧가루", "고춧가루"),
                         ("살균전란액", "계란"), ("호두분태", "호두"),
                         ("분리대두단백분말", "분리대두단백")]:
            r = resolution(raw)
            self.assertIsNotNone(r, raw)
            self.assertEqual((r.entry.key, r.match_type), (key, "affix"), raw)

    def test_affix_match_caps_confidence_at_medium(self):
        r = resolution("냉동다진마늘")
        self.assertEqual(r.entry.confidence, "high")
        self.assertEqual(r.confidence, "medium")

    def test_low_confidence_is_not_raised(self):
        self.assertEqual(ONTO.lookup("천연향료").confidence, "low")
        self.assertEqual(resolution("천연향료분말").confidence, "low")

    def test_fewest_strips_wins(self):
        self.assertEqual(resolution("생강분말").entry.key, "생강")

    def test_exact_match_is_never_stripped(self):
        r = resolution("생강")
        self.assertEqual((r.entry.key, r.match_type, r.confidence), ("생강", "exact", "high"))

    def test_pork_survives_stripping(self):
        e = entry("냉동돈육")
        self.assertEqual((e.pork, e.halal), ("yes", "prohibited"))

    def test_bare_affix_stays_unknown(self):
        for raw in ("분말", "냉동", "농축액"):
            self.assertIsNone(entry(raw), raw)

    def test_alternatives_are_stripped_too(self):
        r = resolution("냉동마늘 또는 다진생강")
        self.assertEqual((r.entry.key, r.match_type), ("마늘", "affix"))


class RiskRoots(unittest.TestCase):
    def roots(self, raw):
        return [(r.entry.key, r.match_type) for r in ONTO.resolve(parse(raw)[0])]

    def test_strong_pork_roots_are_prohibited(self):
        # decided 2026-10-07: the name itself names pork → enough for 회피
        for raw in ("돼지머리고기", "돼지염통", "돼지갈매기살", "돈육소시지"):
            r = resolution(raw)
            self.assertEqual(r.match_type, "root", raw)
            self.assertEqual((r.entry.pork, r.entry.halal), ("yes", "prohibited"), raw)

    def test_roots_add_allergens(self):
        self.assertIn("milk", entry("우유단백").allergens)
        self.assertIn("wheat", entry("밀글루텐").allergens)

    def test_root_never_clears(self):
        e = entry("우유크림베이스")   # 우유단백 became an alias of 유단백 (2026-10-23)
        self.assertEqual((e.pork, e.alcohol, e.vegetarian, e.halal),
                         ("possible", "possible", "uncertain", "doubtful"))

    def test_trap_words_get_no_allergen(self):
        for raw in ("밀감", "난소화성말토덱스트린", "게맛살", "우유맛", "돼지감자",
                    "밀크씨슬추출물", "샐라드", "딸기향", "약모밀추출분말", "당밀추출물",
                    "글루코아밀라아제", "둥굴레분말", "청미래덩굴뿌리", "토굴숙성된장",
                    "잣나무잎", "밀크향분말", "쇠고기맛분말", "치즈향오일",
                    "닭고기맛베이스", "밀리타리스동충하초", "나무토마토열매"):
            found = ONTO.resolve(parse(raw)[0])
            self.assertFalse([r for r in found if r.match_type == "root"], raw)
            self.assertFalse([a for r in found for a in r.entry.allergens
                              if a in {"wheat", "egg", "crab", "milk", "pork"}], raw)

    def test_excluded_word_does_not_hide_a_real_root(self):
        self.assertIn(("밀", "root"), self.roots("밀감밀가루분해물"))

    def test_longer_root_wins_its_span(self):
        self.assertEqual(self.roots("메밀국수"), [("메밀", "root")])
        self.assertIn("buckwheat", entry("모밀").allergens)
        self.assertNotIn("wheat", entry("모밀").allergens)

    def test_walnut_oil_is_walnut_not_soy_milk(self):
        self.assertEqual(entry("호두유").allergens, ("walnut",))

    def test_starch_derived_is_not_milk_powder(self):
        self.assertEqual(self.roots("밀전분유래난소화성말토덱스트린"), [("밀", "root")])

    def test_known_names_never_fall_through_to_roots(self):
        self.assertEqual(resolution("돼지고기").match_type, "exact")
        self.assertEqual(resolution("냉동돈육").match_type, "affix")


class OntologyV1Additions(unittest.TestCase):
    def test_new_affixes(self):
        self.assertEqual(entry("피칸견과").key, "씨앗")
        self.assertEqual(entry("구운아몬드").key, "아몬드분말")
        self.assertEqual(entry("압착올리브유").key, "올리브유")

    def test_lemon_forms_resolve(self):
        for raw in ("레몬", "레몬농축액", "레몬즙", "레몬주스", "레몬착즙액"):
            self.assertEqual(entry(raw).key, "레몬", raw)

    def test_juice_and_drink_bases_resolve(self):
        # 모구모구 망고맛 (phone test 2026-10-29)
        self.assertEqual(entry("망고주스").key, "망고")
        self.assertEqual(entry("코코넛워터").key, "코코넛")
        self.assertEqual(entry("겔란검").key, "아라비아검")

    def test_preparations_stay_opaque(self):
        for raw in ("비타민D3혼합제제", "아미노산혼합분말", "타르색소제제"):
            r = resolution(raw)
            self.assertEqual((r.entry.key, r.match_type, r.confidence),
                             ("혼합제제", "category", "low"), raw)

    def test_unnamed_flavours_stay_caution(self):
        for raw in ("포도향", "사과향", "바닐라에센스", "돼지고기향"):
            r = resolution(raw)
            self.assertEqual(r.entry.key, "기타향료", raw)
            self.assertEqual((r.entry.pork, r.entry.halal), ("possible", "doubtful"), raw)

    def test_vanillin_is_not_vanilla_extract(self):
        # decided 2026-10-13: crystalline vanillin has no ethanol carrier; extracts do
        self.assertEqual((entry("바닐린").halal, entry("바닐린").alcohol), ("none_known", "no"))
        self.assertEqual(entry("에틸바닐린").key, "바닐린")
        for raw in ("바닐라향", "바닐라추출물"):
            self.assertEqual((entry(raw).key, entry(raw).halal, entry(raw).alcohol),
                             ("바닐라향", "doubtful", "possible"), raw)

    def test_allergen_bearing_names_resolve(self):
        # found by src.coverage on consumer products (2026-10-13)
        for raw, allergen in (("밀전분", "wheat"), ("백태", "soy"), ("분리유단백분말", "milk"),
                              ("난각칼슘", "egg"), ("볶음땅콩", "peanut"), ("캐슈견과", "tree_nut")):
            self.assertIn(allergen, resolution(raw).entry.allergens, raw)
        self.assertEqual(entry("과실주").alcohol, "yes")
        self.assertEqual(resolution("바나나농축과즙").entry.key, "바나나")

    def test_new_animal_and_allergen_entries(self):
        self.assertEqual(entry("돼지지방").pork, "yes")
        self.assertEqual(entry("돼지지방").halal, "prohibited")
        self.assertIn("milk", entry("유당").allergens)
        self.assertIn("wheat", entry("밀글루텐").allergens)
        self.assertIn("soy", entry("원액두유").allergens)
        self.assertEqual(entry("엘라스틴가수분해물").vegetarian, "no")
        self.assertEqual(entry("L-시스틴").animal, "source_dependent")

    def test_category_match_keeps_root_allergens(self):
        found = ONTO.resolve(parse("치즈혼합분말")[0])
        self.assertEqual(found[0].entry.key, "혼합제제")
        self.assertIn("milk", [a for r in found for a in r.entry.allergens])

    def test_mandarin_is_not_wheat(self):
        e = entry("밀감")
        self.assertEqual((e.key, e.allergens), ("감귤", ()))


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
