"""Decision engine tests: verdict rules, priority, completeness and traceability."""
import random
import unittest

from src.judge import (ALL_RULES, AVOID, CAUTION, INFO, NOT_CERTIFIED, SAFE, UNVERIFIED,
                       Profile, aggregate, assess, judge, judge_text)
from src.parser import parse

HALAL = Profile(halal=True)
PORK = Profile(avoid_pork=True)
ALCOHOL = Profile(avoid_alcohol=True)
VEGAN = Profile(vegan=True)
UNKNOWN = "존재하지않는원료"      # stands for any ingredient the ontology does not know


def overall(profile, raw):
    return judge_text(profile, raw).overall


def finding(verdict, raw):
    [f] = [f for f in verdict.findings if f.raw == raw]
    return f


class GoldenCases(unittest.TestCase):
    def test_explicit_pork_is_avoid_for_pork_and_halal(self):
        for raw in ("돼지고기", "돈육", "라드", "돼지고기(국산)"):
            self.assertEqual(overall(PORK, raw), AVOID, raw)
            self.assertEqual(overall(HALAL, raw), AVOID, raw)

    def test_pork_root_inside_unknown_name_is_avoid(self):
        self.assertEqual(overall(PORK, "돼지지방"), AVOID)

    def test_jerusalem_artichoke_is_not_pork(self):
        self.assertNotEqual(overall(PORK, "돼지감자"), AVOID)

    def test_gelatin_is_caution(self):
        self.assertEqual(overall(HALAL, "젤라틴"), CAUTION)
        self.assertEqual(overall(PORK, "젤라틴"), CAUTION)
        self.assertEqual(overall(Profile(vegetarian=True), "젤라틴"), AVOID)

    def test_ethanol_depends_on_profile(self):
        self.assertEqual(overall(HALAL, "주정"), CAUTION)
        self.assertEqual(overall(ALCOHOL, "주정"), AVOID)
        self.assertEqual(overall(PORK, "주정"), SAFE)

    def test_plain_ingredients_are_safe_but_not_certified(self):
        v = judge_text(HALAL, "정제수, 설탕")
        self.assertEqual(v.overall, SAFE)
        self.assertTrue(v.completeness.complete)
        self.assertIn(NOT_CERTIFIED, v.caveats)

    def test_unknown_item_is_unverified(self):
        v = judge_text(HALAL, UNKNOWN)
        self.assertEqual(v.overall, UNVERIFIED)
        self.assertEqual(v.findings[0].hits[0].reason, "ingredient not recognised")

    def test_opaque_category_is_unverified_not_caution(self):
        for raw in ("혼합제제", "소스", "기타가공품", "비타민D3혼합제제"):
            self.assertEqual(overall(PORK, raw), UNVERIFIED, raw)

    def test_flavouring_is_caution_for_halal_but_a_note_for_pork(self):
        for raw in ("천연향료", "합성향료", "딸기향"):
            self.assertEqual(overall(PORK, raw), SAFE, raw)
            self.assertEqual(judge_text(PORK, raw).findings[0].severity, INFO, raw)
        self.assertEqual(overall(HALAL, "천연향료"), CAUTION)
        self.assertEqual(overall(HALAL, "합성착향료(Ethanol)"), CAUTION)
        self.assertEqual(overall(ALCOHOL, "합성착향료(Ethanol)"), AVOID)

    def test_margarine_is_judged_by_declared_fats_only(self):
        veg = Profile(vegetarian=True)
        self.assertEqual(overall(veg, "마가린"), CAUTION)                     # fats not declared
        self.assertEqual(overall(veg, "마가린(팜유, 탈지분유)"), SAFE)
        self.assertEqual(overall(veg, "마가린(팜유, 우지)"), AVOID)
        self.assertEqual(overall(veg, f"마가린(팜유, {UNKNOWN})"), CAUTION)   # not fully declared
        self.assertEqual(overall(VEGAN, "마가린(팜유, 탈지분유)"), AVOID)     # milk
        self.assertEqual(overall(PORK, "마가린"), CAUTION)                    # like 쇼트닝
        self.assertEqual(overall(HALAL, "마가린"), CAUTION)
        self.assertEqual(overall(PORK, "마가린(팜유, 탈지분유)"), SAFE)

    def test_vegetable_creamer_is_vegetarian_not_vegan(self):
        self.assertEqual(overall(Profile(vegetarian=True), "식물성크림"), SAFE)
        self.assertEqual(overall(VEGAN, "식물성크림"), CAUTION)

    def test_allergen(self):
        milk = Profile(allergens={"milk"})
        self.assertEqual(overall(milk, "탈지분유"), AVOID)
        self.assertEqual(overall(milk, "치즈혼합분말"), AVOID)   # root still finds milk
        self.assertEqual(overall(milk, "정제수"), SAFE)
        with self.assertRaises(ValueError):
            Profile(allergens={"gluten"})


class ConflictResolution(unittest.TestCase):
    """The table from the 2026-10-08 brief."""

    def test_table(self):
        cases = [
            ("돼지고기, 젤라틴", HALAL, AVOID),
            ("라드, 주정", HALAL, AVOID),
            ("젤라틴, 주정", HALAL, CAUTION),
            ("주정, 설탕", ALCOHOL, AVOID),
            (f"젤라틴, {UNKNOWN}", HALAL, CAUTION),
            (f"정제수, {UNKNOWN}", HALAL, UNVERIFIED),
            ("정제수, 설탕, 밀가루", PORK, SAFE),
        ]
        for raw, profile, expected in cases:
            self.assertEqual(overall(profile, raw), expected, raw)

    def test_caution_with_incomplete_label_says_so(self):
        v = judge_text(HALAL, f"젤라틴, {UNKNOWN}")
        self.assertEqual(v.overall, CAUTION)
        self.assertFalse(v.completeness.complete)
        self.assertEqual(v.completeness.unassessed, 1)
        self.assertTrue(any("could not be assessed" in c for c in v.caveats))

    def test_secondary_findings_are_kept_under_avoid(self):
        v = judge_text(HALAL, f"돼지고기, 젤라틴, {UNKNOWN}, 정제수")
        self.assertEqual(v.overall, AVOID)
        self.assertEqual([f.severity for f in v.findings], [AVOID, CAUTION, UNVERIFIED])

    def test_order_independent(self):
        raw = ["돼지고기", "젤라틴", "주정", UNKNOWN, "정제수", "혼합제제", "설탕", "천연향료"]
        base = judge_text(HALAL, ", ".join(raw))
        rng = random.Random(7)
        for _ in range(20):
            rng.shuffle(raw)
            v = judge_text(HALAL, ", ".join(raw))
            self.assertEqual(v.overall, base.overall)
            self.assertEqual(v.findings, base.findings)
            self.assertEqual(v.completeness, base.completeness)


class HalalInheritance(unittest.TestCase):
    def test_halal_includes_pork_rule(self):
        self.assertIn("pork", HALAL.rules())
        self.assertNotIn("alcohol", HALAL.rules())

    def test_every_pork_avoid_is_halal_avoid(self):
        for raw in ("돼지고기", "돈골", "돈지", "라드", "돼지지방", "돈까스소스"):
            if overall(PORK, raw) == AVOID:
                self.assertEqual(overall(HALAL, raw), AVOID, raw)

    def test_one_finding_per_ingredient(self):
        v = judge_text(HALAL, "돼지고기")
        self.assertEqual(len(v.findings), 1)
        self.assertEqual({h.rule for h in v.findings[0].hits}, {"pork", "halal"})

    def test_combined_profile_keeps_one_finding(self):
        v = judge_text(Profile(halal=True, avoid_pork=True, avoid_alcohol=True), "주정")
        self.assertEqual(len(v.findings), 1)
        self.assertEqual(v.overall, AVOID)              # strict alcohol rule wins


class MissingData(unittest.TestCase):
    def test_no_ingredient_list(self):
        for raw in ("", "   "):
            v = judge_text(HALAL, raw)
            self.assertEqual(v.overall, UNVERIFIED)
            self.assertFalse(v.completeness.complete)
            self.assertIn("No ingredient list available.", v.caveats)

    def test_root_only_item_is_partial(self):
        # 우육 inside an unknown name: beef is known, everything else is not
        v = judge_text(PORK, "우육엑기스분말x")
        self.assertEqual(v.overall, UNVERIFIED)
        self.assertIn("only partly recognised", v.findings[0].hits[0].reason)
        self.assertEqual(overall(HALAL, "우육엑기스분말x"), CAUTION)   # beef asserts halal doubtful
        # a flavour name never root-matches, so it is simply not recognised
        self.assertEqual(overall(PORK, "소고기맛조미베이스분말"), UNVERIFIED)


class ListedContents(unittest.TestCase):
    """Policy 2026-10-23: a mixture or category that lists its components is judged by them."""

    def test_unknown_name_with_known_contents_is_safe(self):
        self.assertEqual(overall(PORK, f"{UNKNOWN}[물엿, 설탕, 쌀조청]"), SAFE)
        self.assertEqual(overall(PORK, "복합조미식품[정제소금]"), SAFE)

    def test_a_bare_category_is_still_a_gap(self):
        self.assertEqual(overall(PORK, "복합조미식품"), UNVERIFIED)

    def test_unknown_component_is_its_own_gap(self):
        v = judge_text(PORK, f"{UNKNOWN}[설탕, 존재하지않는성분]")
        self.assertEqual(v.overall, UNVERIFIED)
        self.assertEqual([f.raw for f in v.findings], ["존재하지않는성분"])

    def test_contents_still_decide_conflicts(self):
        self.assertEqual(overall(PORK, f"{UNKNOWN}[설탕, 돼지고기]"), AVOID)


class FlavourPolicy(unittest.TestCase):
    def test_flavouring_is_a_note_for_alcohol(self):
        v = judge_text(ALCOHOL, "정제수, 향료")
        self.assertEqual(v.overall, SAFE)
        self.assertEqual(finding(v, "향료").severity, INFO)

    def test_flavouring_stays_caution_for_halal(self):
        self.assertEqual(overall(HALAL, "정제수, 향료"), CAUTION)

    def test_ethanol_itself_is_still_avoid(self):
        self.assertEqual(overall(ALCOHOL, "정제수, 주정"), AVOID)
        self.assertEqual(overall(ALCOHOL, "식초(옥수수주정, 정제수)"), AVOID)


class Traceability(unittest.TestCase):
    def test_finding_cites_label_text_and_match(self):
        v = judge_text(PORK, "정제수, 돼지고기(국산)")
        f = v.findings[0]
        self.assertEqual(f.raw, "돼지고기(국산)")
        self.assertEqual(f.matches[0][:2], ("돼지고기", "exact"))
        self.assertTrue(all(h.via for h in f.hits))

    def test_nested_item_keeps_its_path(self):
        v = judge_text(PORK, "양념(간장, 돼지고기)")
        f = finding(v, "돼지고기")
        self.assertEqual(f.path, ("양념(간장, 돼지고기)",))

    def test_function_class_defers_to_named_substance(self):
        self.assertEqual(overall(HALAL, "유화제(대두레시틴)"), SAFE)
        self.assertEqual(overall(HALAL, "유화제"), CAUTION)
        v = judge_text(HALAL, "폴리소르베이트[유화제]")
        self.assertEqual([m[0] for m in v.findings[0].matches], ["폴리소르베이트"])

    def test_likely_vegan_is_a_note_only(self):
        v = judge_text(VEGAN, "설탕")
        self.assertEqual(v.overall, SAFE)
        self.assertEqual(v.findings[0].severity, INFO)

    def test_judge_accepts_parsed_items(self):
        self.assertEqual(judge(PORK, parse("돼지고기")).overall, AVOID)



class AssessAllThenFilter(unittest.TestCase):
    """The web app assesses every rule once and filters by profile later."""

    def test_equals_judge(self):
        labels = [
            "돼지고기, 젤라틴, 주정, 정제수", f"마가린(팜유, 탈지분유), {UNKNOWN}, 천연향료",
            "유화제(대두레시틴), 폴리소르베이트[유화제], 치즈혼합분말, 우육엑기스분말x",
            "양념(간장, 돼지고기), 밀가루(밀:미국산), 새우, 설탕", "",
        ]
        profiles = [HALAL, PORK, ALCOHOL, VEGAN, Profile(vegetarian=True),
                    Profile(halal=True, allergens={"milk", "wheat", "shrimp"}),
                    Profile(allergens={"soy"}), Profile()]
        for raw in labels:
            assessed = assess(parse(raw), ALL_RULES)
            for p in profiles:
                self.assertEqual(aggregate(assessed, p), judge(p, parse(raw)), (raw, p))


if __name__ == "__main__":
    unittest.main()
