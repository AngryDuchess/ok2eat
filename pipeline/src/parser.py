"""Parser for Korean food ingredient strings (원재료명).

Turns a C002 RAWMTRL_NM string (or OCR'd label text) into a list of Items.
Every Item keeps its raw text; `key` is the normalized lookup key that the
ontology joins on. The parser does not decide anything dietary — that is the
ontology's job, so a token it cannot interpret stays visible instead of being
guessed.

    "정제수, 밀가루(밀:미국산), 유화제(대두레시틴, 글리세린), 천연향료(Pepper, black)"
    → 정제수
    → 밀가루   inner=[밀 origin=미국산]
    → 유화제   inner=[대두레시틴, 글리세린]
    → 천연향료 notes=[Pepper, black]
"""
import re
import unicodedata
from dataclasses import dataclass, field
from typing import List, Optional


OPEN, CLOSE = "([{", ")]}"

# Paren content that is an origin annotation, e.g. (미국산), (국산), (외국산:호주,미국)
COUNTRIES = {
    "국산", "국내산", "외국산", "수입산", "미국", "중국", "호주", "캐나다", "프랑스",
    "독일", "일본", "베트남", "태국", "인도", "인도네시아", "말레이시아", "필리핀",
    "브라질", "아르헨티나", "칠레", "뉴질랜드", "러시아", "영국", "이탈리아", "스페인",
    "네덜란드", "벨기에", "덴마크", "멕시코", "페루", "미얀마", "파키스탄", "터키",
    "우크라이나", "헝가리", "폴란드", "노르웨이", "아일랜드", "스리랑카", "케냐", "가나",
    "에콰도르", "콜롬비아", "이스라엘", "남아공", "대만", "북한",
    # added 2026-10-23 from real labels (바나나농축퓨레:인도산, 코스타리카산; 페퍼민트 100%(…세르비아산))
    "코스타리카", "불가리아", "세르비아", "이집트", "싱가포르", "스위스", "오스트리아", "스웨덴",
    "핀란드", "포르투갈", "그리스", "체코", "슬로바키아", "슬로베니아", "크로아티아", "루마니아",
    "리투아니아", "라트비아", "에스토니아", "아이슬란드", "스코틀랜드", "몽골", "카자흐스탄",
    "우즈베키스탄", "사우디아라비아", "이란", "남아프리카공화국", "남아프리카", "모로코", "튀니지",
    "에티오피아", "탄자니아", "우간다", "코트디부아르", "나이지리아", "마다가스카르", "과테말라",
    "온두라스", "니카라과", "파라과이", "우루과이", "볼리비아", "베네수엘라", "도미니카", "파나마",
    "엘살바도르", "라오스", "캄보디아", "방글라데시", "네팔", "피지", "파푸아뉴기니", "홍콩", "유럽",
    "동남아", "중남미",
}
ORIGIN_RE = re.compile(
    r"^(?:(?:" + "|".join(sorted(COUNTRIES, key=len, reverse=True)) + r")산?|[가-힣]{1,6}(?:도|시|군)산)(?:등)?$"
)
# Label decorations on a name: 헤이즐넛 13%, 향료 2종, 국산 원유, 변성전분1, 밀가루II
COUNT_RE = re.compile(r"\s*\d+\s*종$")
AMOUNT_RE = re.compile(r"\s*[\d,.]+\s*(?:억|만)?\s*CFU.*$", re.I)   # 유산균(…) 4,000억 CFU 이상/800 g 당
VARIANT_RE = re.compile(r"(?<=[가-힣])(?:[1-9]|\d+호|I{1,3}|Ⅰ|Ⅱ|Ⅲ)$")   # 콘그릿스3호
# Bracket content that grades or measures rather than lists: (체세포수 기준 1급), (4,000억 CFU)
GRADE_RE = re.compile(r"기준|등급|\d\s*급|CFU", re.I)

# FEMA/INS-style numeric codes, e.g. 프로필렌글리콜[2940]
CODE_RE = re.compile(r"^[0-9]{3,5}[a-z]?$")
# 식품첨가물 functional class names (용도명) — when bracketed after a substance
# they label it rather than add an ingredient
FUNCTION_CLASSES = {
    "유화제", "산도조절제", "보존료", "산화방지제", "감미료", "착색료", "착향료",
    "증점제", "안정제", "향미증진제", "팽창제", "표백제", "발색제", "영양강화제",
    "젤형성제", "피막제", "습윤제", "응고제", "고결방지제", "거품제거제", "소포제",
    "밀가루개량제", "제조용제", "추출용제", "분사제", "살균제", "효소제",
}
# Percent / content annotations, e.g. (10%), (고형분 20%)
PERCENT_RE = re.compile(r"\d+(?:\.\d+)?\s*%")


@dataclass
class Item:
    raw: str                                   # exactly as it appeared (trimmed)
    name: str                                  # head text, brackets removed
    key: str                                   # normalized lookup key
    inner: List["Item"] = field(default_factory=list)      # sub-ingredients
    alternatives: List[str] = field(default_factory=list)  # keys of "A 또는 B"
    origin: List[str] = field(default_factory=list)
    notes: List[str] = field(default_factory=list)         # English names, codes, %, 함유 …
    depth: int = 0

    def walk(self):
        """Yield this item and every nested inner item."""
        yield self
        for i in self.inner:
            yield from i.walk()


def normalize_key(s: str) -> str:
    """Lookup key: NFKC, no whitespace, no trademark marks, '과.채' → '과채'."""
    s = unicodedata.normalize("NFKC", s)
    s = s.replace("®", "").replace("™", "").replace("·", "").replace("ㆍ", "")
    s = re.sub(r"(?<=[가-힣])\.(?=[가-힣])", "", s)
    s = re.sub(r"\s+", "", s)
    return s.strip(" .-*")


def split_top(s: str, sep: str = ",") -> List[str]:
    """Split on `sep` only outside any (), [], {} (and not inside a number: 4,000억)."""
    parts, depth, cur = [], 0, []
    for i, ch in enumerate(s):
        if ch in OPEN:
            depth += 1
        elif ch in CLOSE:
            depth = max(0, depth - 1)   # tolerate stray ')' (168 C002 rows are unbalanced)
        thousands = ch == "," and i > 0 and s[i - 1].isdigit() and re.match(r"\d{3}(?!\d)", s[i + 1:])
        if ch == sep and depth == 0 and not thousands:
            parts.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
    parts.append("".join(cur))
    return [p.strip() for p in parts if p.strip()]


def _groups(part: str):
    """Split 'head(a)(b)[c]tail' into head text and the list of bracket contents."""
    head, groups, depth, cur = [], [], 0, []
    for ch in part:
        if ch in OPEN:
            if depth > 0:
                cur.append(ch)
            depth += 1
        elif ch in CLOSE and depth > 0:
            depth -= 1
            if depth == 0:
                groups.append("".join(cur).strip())
                cur = []
            else:
                cur.append(ch)
        elif depth > 0:
            cur.append(ch)
        elif ch not in CLOSE:
            head.append(ch)
    if depth > 0 and cur:                         # unclosed '(' — keep what we have
        groups.append("".join(cur).strip())
    return "".join(head).strip(), [g for g in groups if g]


def _split_origin(s: str) -> List[str]:
    return [x.strip() for x in re.split(r"[,/]", s) if x.strip()]


def _is_origin(s: str) -> bool:
    bits = [normalize_key(x) for x in re.split(r"[,/·]", s) if x.strip()]
    return bool(bits) and all(ORIGIN_RE.match(b) for b in bits)


def _is_note(s: str) -> bool:
    """Bracket content that annotates rather than lists ingredients."""
    if not re.search(r"[가-힣]", s):             # English name / code: (Pepper, black), [2940]
        return True
    if normalize_key(s) in FUNCTION_CLASSES:     # 폴리소르베이트[유화제]
        return True
    # 무수 = anhydrous form, as in 구연산(무수)
    # 혼합형 (d-토코페롤(혼합형)) and 함수 = hydrous (정제소금(함수)) describe the form
    form = re.sub(r"[(\[{].*", "", s).strip()           # 함수(국산) → 함수
    if PERCENT_RE.search(s) or normalize_key(s).endswith("함유") or form in ("고시형", "국내제조", "무수", "혼합형", "함수"):
        return True
    return bool(GRADE_RE.search(s))


def _clean_head(head: str, item_origin: List[str], notes: List[str]) -> str:
    """Move a label's decorations off the name: percentages, amounts, counts, a leading origin."""
    for m in PERCENT_RE.findall(head):
        notes.append(m.strip())
    head = PERCENT_RE.sub(" ", head).strip()
    m = AMOUNT_RE.search(head)
    if m and head[:m.start()].strip():
        notes.append(m.group().strip())
        head = head[:m.start()].strip()
    m = COUNT_RE.search(head)
    if m and head[:m.start()].strip():
        notes.append(m.group().strip())
        head = head[:m.start()].strip()
    first, _, rest = head.partition(" ")
    if rest.strip() and _is_origin(first):            # 국산 원유
        item_origin.append(first)
        head = rest.strip()
    name, sep, place = head.rpartition("/")
    if sep and name.strip() and _is_origin(place):     # 팜유/말레이시아, 변성전분/태국산
        item_origin.append(place.strip())
        head = name.strip()
    return head


def _without_variant(key: str) -> Optional[str]:
    """변성전분1 → 변성전분, 밀가루II → 밀가루: tried only if the full name isn't known (오메가3)."""
    m = VARIANT_RE.search(key)
    return key[:m.start()] if m and len(key) > len(m.group()) + 1 else None


def _parse_part(part: str, depth: int) -> Optional[Item]:
    head, groups = _groups(part)
    if not head and groups:                       # bracket-only part
        head, groups = groups[0], groups[1:]
    if not head:
        return None
    origin, notes = [], []
    head = _clean_head(head, origin, notes)
    item = Item(raw=part, name=head, key=normalize_key(head), origin=origin, notes=notes, depth=depth)
    if not item.key:
        return None

    if "또는" in head:
        item.alternatives = [normalize_key(a) for a in re.split(r"\s*또는\s*", head) if a.strip()]
    elif _without_variant(item.key):
        item.alternatives = [_without_variant(item.key)]

    for g in groups:
        child_origin = []
        g = g.replace(";", ":")                   # labels print (팜유;말레이시아산) too
        if ":" in g:                              # (밀:미국산) or (외국산:미국,호주)
            left, right = g.split(":", 1)
            if _is_origin(left):
                item.origin += _split_origin(left)
                if _is_origin(right):             # (외국산:미국,호주)
                    item.origin += _split_origin(right)
                    continue
                g = right                         # (영국산: 귀리분말, 설탕) — origin, then the list
            elif _is_origin(right):               # (밀:미국산) — origin belongs to 밀
                child_origin = _split_origin(right)
                g = left
        flavour_name = item.key.endswith(("향료", "향")) and normalize_key(g).endswith("향")
        if _is_origin(g):
            item.origin += _split_origin(g)
        elif CODE_RE.match(g) or _is_note(g) or flavour_name:   # 향료(바닐린향): which flavour, not a part
            item.notes.append(g)
        else:
            for sub in split_top(g):
                if not re.search(r"[가-힣]", sub):    # 유산균(S. thermophilus, …, LGG유산균)
                    item.notes.append(sub)
                    continue
                child = _parse_part(sub, depth + 1)
                if child:
                    child.origin += child_origin
                    item.inner.append(child)
    return item


def parse(raw: str) -> List[Item]:
    """Parse a full 원재료명 string into top-level Items (in label order)."""
    if not raw or not raw.strip():
        return []
    raw = unicodedata.normalize("NFKC", raw)
    items = []
    for part in split_top(raw):
        it = _parse_part(part, 0)
        if it:
            items.append(it)
    return items


def keys(items: List[Item]) -> List[str]:
    """Every normalized key in the parse, nested and alternatives included."""
    out = []
    for top in items:
        for it in top.walk():
            out.append(it.key)
            out.extend(a for a in it.alternatives if a != it.key)
    return out


if __name__ == "__main__":
    for test in [
        "정제수, 밀가루(밀:미국산), 설탕, 대두유, 유화제(대두레시틴, 글리세린), 산도조절제",
        "천연향료(Pepper, black), 프로필렌글리콜[2940], 폴리소르베이트[유화제]",
        "유채유 또는 카놀라유, 건조효모(아연함유), 과.채가공품, 골드 카무트® 브랜드 밀",
    ]:
        print(f"\n{test}")
        for top in parse(test):
            for it in top.walk():
                extra = {k: v for k, v in (("origin", it.origin), ("notes", it.notes),
                                           ("alt", it.alternatives)) if v}
                print(f"  {'  ' * it.depth}{it.key}  {extra if extra else ''}")
