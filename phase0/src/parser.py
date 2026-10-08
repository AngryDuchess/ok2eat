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
}
ORIGIN_RE = re.compile(
    r"^(?:(?:" + "|".join(sorted(COUNTRIES, key=len, reverse=True)) + r")산?|[가-힣]{1,6}(?:도|시|군)산)$"
)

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
    """Split on `sep` only outside any (), [], {}."""
    parts, depth, cur = [], 0, []
    for ch in s:
        if ch in OPEN:
            depth += 1
        elif ch in CLOSE:
            depth = max(0, depth - 1)   # tolerate stray ')' (168 C002 rows are unbalanced)
        if ch == sep and depth == 0:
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
    if PERCENT_RE.search(s) or normalize_key(s).endswith("함유") or s in ("고시형", "국내제조", "무수"):
        return True
    return False


def _parse_part(part: str, depth: int) -> Optional[Item]:
    head, groups = _groups(part)
    if not head and groups:                       # bracket-only part
        head, groups = groups[0], groups[1:]
    if not head:
        return None
    item = Item(raw=part, name=head, key=normalize_key(head), depth=depth)
    if not item.key:
        return None

    if "또는" in head:
        item.alternatives = [normalize_key(a) for a in re.split(r"\s*또는\s*", head) if a.strip()]

    for g in groups:
        child_origin = []
        if ":" in g:                              # (밀:미국산) or (외국산:미국,호주)
            left, right = g.split(":", 1)
            if _is_origin(left):                  # (외국산:미국,호주)
                item.origin += _split_origin(g.replace(":", ","))
                continue
            if _is_origin(right):                 # (밀:미국산) — origin belongs to 밀
                child_origin = _split_origin(right)
                g = left
        if _is_origin(g):
            item.origin += _split_origin(g)
        elif CODE_RE.match(g) or _is_note(g):
            item.notes.append(g)
        else:
            for sub in split_top(g):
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
