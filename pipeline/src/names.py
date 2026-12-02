"""English names for the results page (M8, 2026-12-02).

The data has only Korean product names, makers and categories, and ingredients the
ontology doesn't know are Korean too. The first time a product is opened, its
name, maker, category and those ingredient names go to Gemini in one short request;
the answers are kept in web/data/names.db, so every later view is free. Display
only: a translated ingredient name never changes a verdict (an unknown ingredient
stays unchecked). Shoppers are never told the English came from a model.
"""
import sqlite3
import threading
from datetime import datetime
from pathlib import Path
from typing import Dict, List

from src.label_vision import generate

DB = Path(__file__).resolve().parents[2] / "web" / "data" / "names.db"
MODEL = "gemini-3.5-flash-lite"

PROMPT = """Translate Korean food package information into English for a foreign shopper in Korea.

Product name: {name}
Maker: {maker}
Category: {category}
Ingredient names: {terms}

Rules:
- name: the product name in natural English. Keep brand names as the brand writes them in English when you know it for certain (신라면 → Shin Ramyun, 불닭볶음면 → Buldak Stir-fried Noodles); otherwise romanize the brand part and translate the descriptive part (e.g. "Jjajang Ramen"). "" if the product name is empty.
- maker: the company's English name when you know it for certain (농심 → Nongshim, 삼양식품 → Samyang Foods); otherwise romanize it. Drop (주), 주식회사 and addresses. "" if empty.
- category: a short English food category (유탕면 → Fried noodles, 과자 → Snack). "" if empty.
- terms: one entry per ingredient name given, in the same order, with `ko` exactly as given and `en` a concise English ingredient name (복합조미식품 → compound seasoning). If a name is unclear or looks misread, romanize it.
Never explain or add notes."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "name": {"type": "STRING"},
        "maker": {"type": "STRING"},
        "category": {"type": "STRING"},
        "terms": {"type": "ARRAY", "items": {"type": "OBJECT", "properties": {
            "ko": {"type": "STRING"}, "en": {"type": "STRING"}}, "required": ["ko", "en"]}},
    },
    "required": ["name", "maker", "category", "terms"],
}

MAX_TERMS = 60
MAX_LEN = 80


class Names:
    """names.db: one row per Korean string (kind: name, maker, category or term)."""

    def __init__(self, path: Path = DB):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.lock = threading.Lock()
        self.db.execute("CREATE TABLE IF NOT EXISTS names (kind TEXT, ko TEXT, en TEXT, created TEXT, "
                        "PRIMARY KEY (kind, ko))")
        self.db.commit()

    def _get(self, kind: str, kos) -> Dict[str, str]:
        kos = [k for k in kos if k]
        if not kos:
            return {}
        with self.lock:
            rows = self.db.execute(f"SELECT ko, en FROM names WHERE kind = ? AND ko IN ({','.join('?' * len(kos))})",
                                   [kind, *kos]).fetchall()
        return dict(rows)

    def _put(self, kind: str, pairs: Dict[str, str]):
        now = datetime.now().isoformat(timespec="seconds")
        with self.lock:
            self.db.executemany("INSERT OR REPLACE INTO names VALUES (?, ?, ?, ?)",
                                [(kind, ko, en, now) for ko, en in pairs.items() if ko and en])
            self.db.commit()

    def english(self, name: str, maker: str, category: str, terms: List[str], key: str, budget: float) -> dict:
        """{"name", "maker", "category", "terms": {ko: en}}: cached answers, the rest from the model
        (one request). ReadError when the model is needed and fails."""
        name, maker, category = (s.strip()[:MAX_LEN] for s in (name, maker, category))
        terms = list(dict.fromkeys(t.strip()[:MAX_LEN] for t in terms if t and t.strip()))[:MAX_TERMS]
        got = {k: self._get(k, [v]).get(v, "") for k, v in (("name", name), ("maker", maker), ("category", category))}
        known = self._get("term", terms)
        todo = [t for t in terms if t not in known]
        missing = {k: v for k, v in (("name", name), ("maker", maker), ("category", category)) if v and not got[k]}
        if missing or todo:
            r = generate([{"text": PROMPT.format(name=missing.get("name", ""), maker=missing.get("maker", ""),
                                                 category=missing.get("category", ""),
                                                 terms=", ".join(todo) or "(none)")}],
                         SCHEMA, MODEL, key, budget)["fields"]
            for k, v in missing.items():
                en = (r.get(k) or "").strip()
                if en:
                    got[k] = en
                    self._put(k, {v: en})
            fresh = {t["ko"]: t["en"].strip() for t in r.get("terms", []) if t.get("ko") in todo and t.get("en")}
            self._put("term", fresh)
            known.update(fresh)
        return {**got, "terms": known}
