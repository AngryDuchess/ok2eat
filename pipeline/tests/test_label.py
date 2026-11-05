import unittest

from src.judge import ALL_RULES, AVOID, CAUTION, SAFE, UNVERIFIED, Profile, aggregate
from src.label import assess_label, read_label

# The allergen line and the four report numbers are as printed on the 얼큰한너구리
# package (handoff 2026-10-12); the ingredient list is shortened for the test.
NEOGURI = """원재료명 : 소맥분(밀:미국산, 호주산), 팜유(말레이시아산), 감자전분(덴마크산),
변성전분, 정제소금, 해물페이스트, 복합조미식품, 소스류, 기타가공품
계란, 우유, 대두, 밀, 게, 새우, 돼지고기, 쇠고기, 오징어, 조개류(홍합 포함) 함유
이 제품은 메밀, 땅콩, 고등어, 토마토, 닭고기, 복숭아를 사용한 제품과 같은 제조시설에서 제조하고 있습니다.
품목보고번호 : 19760342001153(안양), 198603600072(안성), 2001054954178(구미), 19720154001107(부산)
내용량 : 120 g"""


def verdict(text, profile):
    la = assess_label(read_label(text), ALL_RULES)
    return aggregate(la.items, profile), la


class ReadLabelTest(unittest.TestCase):
    def test_neoguri_parts(self):
        r = read_label(NEOGURI)
        self.assertEqual(r.declared, ["계란", "우유", "대두", "밀", "게", "새우", "돼지고기",
                                      "쇠고기", "오징어", "조개류"])
        self.assertTrue(r.declared_raw.startswith("계란") and r.declared_raw.endswith("함유"))
        self.assertEqual(r.report_numbers, ["19760342001153", "198603600072",
                                            "2001054954178", "19720154001107"])
        self.assertEqual(len(r.cross_contact), 1)
        self.assertIn("같은 제조시설", r.cross_contact[0])
        self.assertTrue(r.ingredients.startswith("소맥분(밀:미국산, 호주산)"))
        self.assertTrue(r.ingredients.endswith("기타가공품"))
        for word in ("함유", "제조시설", "내용량", "1976"):
            self.assertNotIn(word, r.ingredients)

    def test_plain_paste_is_the_ingredient_list(self):
        r = read_label("정제수, 설탕, 젤라틴")
        self.assertEqual(r.ingredients, "정제수, 설탕, 젤라틴")
        self.assertEqual((r.declared, r.cross_contact, r.report_numbers), ([], [], []))

    def test_declaration_after_list_on_one_line_keeps_the_last_ingredient(self):
        r = read_label("정제수, 설탕, 정제소금, 밀, 대두 함유")
        self.assertEqual(r.declared, ["밀", "대두"])
        self.assertEqual(r.ingredients, "정제수, 설탕, 정제소금")

    def test_bracketed_hamyu_is_not_a_declaration(self):
        r = read_label("건조효모(아연함유), 밀가루")
        self.assertEqual(r.declared, [])
        self.assertEqual(r.ingredients, "건조효모(아연함유), 밀가루")

    def test_non_allergen_hamyu_is_left_alone(self):
        r = read_label("정제수, 녹차추출물, 카페인 함유")
        self.assertEqual(r.declared, [])

    def test_allergy_header_without_hamyu(self):
        r = read_label("원재료명: 정제수, 설탕\n알레르기 유발물질: 우유, 대두")
        self.assertEqual(r.declared, ["우유", "대두"])
        self.assertEqual(r.ingredients, "정제수, 설탕")

    def test_every_declaration_counts(self):
        # 누텔라 앤 고: one box per component
        r = read_label("원재료명: 설탕, 헤이즐넛 / 밀가루, 효모\n"
                       "알레르기 정보 : 우유, 대두 함유.\n알레르기 정보 : 밀 함유.")
        self.assertEqual(r.declared, ["우유", "대두", "밀"])
        self.assertEqual(r.declared_raw, "우유, 대두 함유 / 밀 함유")
        self.assertEqual(r.ingredients, "설탕, 헤이즐넛 / 밀가루, 효모")

    def test_same_facility_without_jejo_siseol(self):
        # 빵부장, 말초스: "같은 시설에서 제조"
        r = read_label("원재료명: 설탕, 밀가루\n이 제품은 밀, 계란을 사용한 제품과 같은 시설에서 제조하고 있습니다.")
        self.assertEqual(len(r.cross_contact), 1)
        self.assertEqual(r.ingredients, "설탕, 밀가루")

    def test_line_breaks_inside_the_list_are_layout(self):
        r = read_label("원재료명: 정제수, 백설\n탕, 젤라틴\n식품유형: 캔디류")
        self.assertEqual(r.ingredients, "정제수, 백설 탕, 젤라틴")

    # OCR text (PaddleOCR-VL reads, 2026-10-23)
    def test_declaration_without_a_comma_before_it(self):
        # 하인즈 케찹: the box sits right after the last ingredient
        r = read_label("원재료명: 정제수, 유기농설탕19%, 천연향료 토마토 함유\n반품 및 교환: 구입처")
        self.assertEqual(r.declared, ["토마토"])
        self.assertEqual(r.ingredients, "정제수, 유기농설탕19%, 천연향료")

    def test_unclosed_ocr_bracket_does_not_hide_the_declaration(self):
        # 구운감자: "{감자전분" never closes; a ")" further on mustn't pair with it
        r = read_label("원재료명: {감자전분(독일산), 정제소금\n밀, 대두, 우유 함유\n고객센터(080)")
        self.assertEqual(r.declared, ["밀", "대두", "우유"])

    def test_cross_contact_sentence_wrapped_over_lines(self):
        # 구운감자: "※이 제품은⏎쇠고기, …같은 제조 시설에⏎서 제조하고 있습니다."
        r = read_label("원재료명: 설탕, 밀가루\n이 제품은\n쇠고기, 돼지고기를 사용한 제품과 같은 제조 시설에\n"
                       "서 제조하고 있습니다.\n식품유형: 과자")
        self.assertIn("쇠고기", r.cross_contact[0])
        self.assertEqual(r.ingredients, "설탕, 밀가루")


class AssessLabelTest(unittest.TestCase):
    def test_declared_pork_makes_neoguri_avoid_for_halal(self):
        v, la = verdict(NEOGURI, Profile(halal=True))
        self.assertEqual(v.overall, AVOID)
        pork = [f for f in v.findings if f.raw == "돼지고기"]
        self.assertEqual(len(pork), 1)
        self.assertEqual(pork[0].severity, AVOID)
        declared = [a.raw for a in la.items[la.declared_from:]]
        self.assertIn("돼지고기", declared)

    def test_without_the_declaration_the_list_alone_is_not_avoid(self):
        v, _ = verdict(read_label(NEOGURI).ingredients, Profile(halal=True))
        self.assertNotEqual(v.overall, AVOID)

    def test_cross_contact_never_counts_as_contains(self):
        # 땅콩 and 닭고기 appear only in the shared-facility sentence
        v, _ = verdict(NEOGURI, Profile(allergens={"peanut"}))
        self.assertFalse(any(h.rule == "allergen:peanut" and h.level == "violation"
                             for f in v.findings for h in f.hits))

    def test_declared_allergens_hit_their_rules(self):
        v, _ = verdict("정제수, 설탕\n우유, 조개류(굴, 홍합 포함) 함유",
                       Profile(allergens={"milk", "shellfish"}))
        self.assertEqual(v.overall, AVOID)
        rules = {h.rule for f in v.findings for h in f.hits if h.level == "violation"}
        self.assertEqual(rules, {"allergen:milk", "allergen:shellfish"})

    def test_declared_beef_is_caution_for_halal(self):
        v, _ = verdict("정제수, 설탕\n쇠고기 함유", Profile(halal=True))
        self.assertEqual(v.overall, CAUTION)

    def test_unknown_item_leaves_no_undeclared_mandatory_allergen_open(self):
        text = "정제수, 설탕, 크림익스트랙트\n대두 함유"
        v, _ = verdict(text, Profile(allergens={"milk"}))
        self.assertEqual(v.overall, SAFE)
        self.assertEqual([f.severity for f in v.findings], ["참고"])
        # sesame isn't a mandatory allergen: the box says nothing about it
        self.assertEqual(verdict(text, Profile(allergens={"sesame"}))[0].overall, UNVERIFIED)
        # other rules still need the ingredient itself
        self.assertEqual(verdict(text, Profile(vegetarian=True))[0].overall, UNVERIFIED)
        # 돼지고기 is a mandatory allergen too, so the pork rule follows the box; halal doesn't
        self.assertEqual(verdict(text, Profile(avoid_pork=True))[0].overall, SAFE)
        self.assertEqual(verdict(text, Profile(halal=True))[0].overall, UNVERIFIED)

    def test_undeclared_pork_settles_may_be_pork(self):
        # pork gelatin must be declared as 돼지고기; halal still depends on slaughter
        self.assertEqual(verdict("정제수, 설탕, 젤라틴\n대두 함유", Profile(avoid_pork=True))[0].overall, SAFE)
        self.assertEqual(verdict("정제수, 설탕, 젤라틴\n돼지고기 함유", Profile(avoid_pork=True))[0].overall, AVOID)
        self.assertEqual(verdict("정제수, 설탕, 젤라틴", Profile(halal=True))[0].overall, CAUTION)
        self.assertEqual(verdict("정제수, 설탕, 젤라틴", Profile(vegetarian=True))[0].overall, AVOID)


# Gemini's reads of real labels (label_photos, products 1, 13 and 22); before the
# 2026-10-23 fixes none of the 22 photographed products got 안전 for any profile.
BANANA_MILK = ("원재료명: 원유(국산), 정제수, 설탕, 바나나농축과즙(바나나농축퓨레:인도산, 코스타리카산), "
               "카로틴, 향료 2종\n우유 함유.")
BISCOFF = ("원재료명: 밀가루, 설탕, 식물성유지(팜유, 유채유), 설탕시럽, 팽창제, 대두분말, 정제소금, 계피\n"
           "알레르기성분: 밀, 대두 함유.")
SEOUL_MILK = ("원재료명: 국산 원유 100%(체세포수 기준 1급, 세균수 기준 1급A)\n우유 함유.\n"
              "품목보고번호: 19760262002296 20050575003288 2020026719235")
NUTELLA = ("원재료명: 누텔라: 설탕, 식물성지방, 헤이즐넛 13%, 탈지분유 8.7%, 저지방코코아파우더 7.4%, 레시틴, "
           "향료(바닐린향) / 브래드스틱: 영양강화밀가루(밀가루, 니코틴산, 환원철, 비타민B1 질산염, 비타민B2, 엽산), "
           "식물성지방, 소금, 맥아추출분말, 효모")


class RealLabelTest(unittest.TestCase):
    def test_plain_products_are_safe(self):
        for text in (BISCOFF, SEOUL_MILK):
            for p in (Profile(halal=True), Profile(avoid_pork=True), Profile(avoid_alcohol=True)):
                self.assertEqual(verdict(text, p)[0].overall, SAFE, (text[:12], p))

    def test_flavouring_is_a_note_for_alcohol_but_caution_for_halal(self):
        self.assertEqual(verdict(BANANA_MILK, Profile(avoid_alcohol=True))[0].overall, SAFE)
        self.assertEqual(verdict(BANANA_MILK, Profile(avoid_pork=True))[0].overall, SAFE)
        self.assertEqual(verdict(BANANA_MILK, Profile(halal=True))[0].overall, CAUTION)

    def test_components_are_headings(self):
        la = assess_label(read_label(NUTELLA), ALL_RULES)
        raws = [a.raw for a in la.items]
        self.assertIn("설탕", raws)
        self.assertNotIn("누텔라: 설탕", raws)
        self.assertEqual(aggregate(la.items, Profile(avoid_pork=True)).overall, SAFE)


if __name__ == "__main__":
    unittest.main()
