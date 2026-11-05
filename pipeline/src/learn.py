"""Ingredients the ontology doesn't know, described by the model (M2, 2026-10-30).

On a label scan, each 원재료명 item the ontology can't resolve at all goes to Gemini,
all names in parallel, in two short steps:
  1. research: a Google Search for what that exact name is made of, which matters
     for suppliers' trade names (미감에스유: an Ilshin Wells soybean-oil emulsifier);
  2. describe: the findings as a row in the ontology's own columns.
(One prompt doing both skipped the search, 2026-10-30.) The pages found are kept
for review. The row is stored in web/data/learned.db at once and added to the
running ontology, so the usual rules judge it and the next scan of that ingredient
needs no model call. The model never gives a verdict: it fills in the row the rules
read. An ontology key always wins over a learned one.

Rows stay 'unreviewed' until the reviewer confirms or rejects them on /review (M5);
rejected rows are never loaded. Names the model doesn't know and can't find
credibly (misreads, obscure trade names) are stored as 'unrecognised', so they
aren't sent again, and stay gaps. Shoppers are never told an answer came from a
model (user decision 2026-10-30).
"""
import json
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from src.label_vision import ReadError, generate
from src.ontology import ALLERGENS, VOCAB, Ontology

DB = Path(__file__).resolve().parents[2] / "web" / "data" / "learned.db"
MODEL = "gemini-3.5-flash-lite"   # with search: ~2 s a step (3.8-flash: ~12 s), same finding
COLUMNS = ("kind", "animal", "pork", "alcohol", "vegetarian", "vegan", "halal")

RESEARCH = """Use Google Search to find what the Korean food ingredient '{name}' is made of: search the exact Korean name with 원재료 or 성분 (supplier or manufacturer spec sheets, 식품안전나라, food additive standards). It appears in this ingredient list: {context}
In 2 or 3 sentences, say what it is and what it is made from, naming any animal, dairy, egg, alcohol or allergen components, and where that information comes from. If you find nothing credible about this exact name, say so."""

PROMPT = """You describe one food ingredient printed on a Korean food label, for an app that checks food against diets (halal, no pork, no alcohol, vegetarian, vegan) and allergies.

Ingredient: {name}
The label's full ingredient list, for context only: {context}
What a web search found about it: {findings}

Base the answer on the findings and on what you know for certain. Be strict and direct:
- Use the definite values whenever the ingredient's identity settles it. Coconut water: animal no, alcohol no, vegan yes. Pork extract: pork yes, halal prohibited.
- Use the open values (pork possible, alcohol possible, vegetarian or vegan uncertain, halal doubtful, animal source_dependent) only when it is commonly made from different sources and neither the name nor the findings say which. Then `source` says in one plain sentence what it is usually made from and what it depends on, e.g. "Usually made from soybeans; it can also come from egg yolk, and the label doesn't say which."
- Otherwise `source` is one short plain sentence on what it is, e.g. "Water from young coconuts."
- allergens: only those it is, or is certainly made from (cheese powder: milk; soy sauce: soy, wheat). Never list an allergen because a product of this kind "often" or "may" contain it; say that in `source` instead.
- halal: prohibited for pork, alcohol as an ingredient, blood and non-halal meat; doubtful when it contains meat or animal fat whose slaughter isn't stated, or a source-dependent animal ingredient; none_known otherwise.
- known: false when you don't know it for certain and the findings say nothing credible about this exact name (or it looks misread). Don't guess.
Write `en` and `source` in English, and never mention searching or yourself in them."""

SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "known": {"type": "BOOLEAN"},
        "en": {"type": "STRING"},
        **{c: {"type": "STRING", "enum": sorted(VOCAB[c])} for c in COLUMNS},
        "allergens": {"type": "ARRAY", "items": {"type": "STRING", "enum": sorted(ALLERGENS)}},
        "source": {"type": "STRING"},
    },
    "required": ["known", "en", *COLUMNS, "allergens", "source"],
}


def _now():
    return datetime.now().isoformat(timespec="seconds")


def _row(key: str, a: dict) -> Optional[dict]:
    """The model's answer as an ontology row, or None when it doesn't know the name."""
    if not isinstance(a, dict) or a.get("known") is not True:
        return None
    try:
        allergens = [x for x in a.get("allergens") or [] if x in ALLERGENS]
        return {"key": key, "en": str(a["en"]).strip(), "allergens": "|".join(allergens),
                "note": str(a["source"]).strip(), **{c: a[c] for c in COLUMNS}}
    except KeyError:
        return None


class Learned:
    """learned.db: one row per ingredient key the model described (or didn't know)."""

    def __init__(self, path: Path = DB):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.execute("""CREATE TABLE IF NOT EXISTS ingredients (key TEXT PRIMARY KEY, raw TEXT,
            en TEXT, kind TEXT, allergens TEXT, animal TEXT, pork TEXT, alcohol TEXT, vegetarian TEXT,
            vegan TEXT, halal TEXT, note TEXT, status TEXT, model TEXT, created TEXT, reviewed TEXT,
            seen INTEGER, sources TEXT, findings TEXT)""")
        have = {r[1] for r in self.db.execute("PRAGMA table_info(ingredients)")}
        for col in ("sources", "findings"):   # rows from before the search
            if col not in have:
                self.db.execute(f"ALTER TABLE ingredients ADD COLUMN {col} TEXT")
        self.db.commit()
        self.lock = threading.Lock()
        self.keys: set = set()   # keys added to the ontology from here

    def load_into(self, onto: Ontology) -> int:
        """Adds every stored description that isn't rejected or unrecognised."""
        names = ("key", "en", "kind", "allergens", "animal", *COLUMNS[2:], "note")
        rows = self.db.execute(f"SELECT {', '.join(names)} FROM ingredients "
                               "WHERE status IN ('unreviewed', 'confirmed')").fetchall()
        for r in rows:
            self._add(onto, dict(zip(names, r)))
        return len(self.keys)

    def _add(self, onto: Ontology, row: dict) -> bool:
        try:
            e = onto.learn({**row, "confidence": "medium"})
        except ValueError as err:   # a value outside the ontology's vocabulary
            print(f"learned row skipped: {err}", flush=True)
            return False
        if e:
            self.keys.add(e.key)
        return bool(e)

    def describe(self, items: List[Tuple[str, str]], context: str, onto: Ontology,
                 key: str, budget: float, model: str = MODEL) -> List[str]:
        """Describes the (key, raw) items not yet in learned.db and adds them to `onto`.
        Returns the keys added. A failed request leaves that name for the next scan;
        ReadError only when every request failed."""
        with self.lock:
            stored = {k for (k,) in self.db.execute(
                f"SELECT key FROM ingredients WHERE key IN ({','.join('?' * len(items))})", [k for k, _ in items])}
            for k in stored:
                self.db.execute("UPDATE ingredients SET seen = seen + 1 WHERE key = ?", (k,))
            self.db.commit()
        todo = [(k, raw) for k, raw in items if k not in stored]
        if not todo:
            return []

        def ask(raw):
            def fill(t, findings=""):
                return t.replace("{name}", raw).replace("{context}", context).replace("{findings}", findings)
            try:
                found = generate([{"text": fill(RESEARCH)}], None, model, key, budget, search=True)
                r = generate([{"text": fill(PROMPT, found["text"].strip() or "nothing")}], SCHEMA, model, key, budget)
                return {**r, "seconds": found["seconds"] + r["seconds"], "sources": found["sources"],
                        "findings": found["text"].strip()}
            except ReadError as e:
                return e

        with ThreadPoolExecutor(max_workers=min(8, len(todo))) as pool:
            results = list(pool.map(ask, [raw for _, raw in todo]))
        failed = [r for r in results if isinstance(r, ReadError)]
        if len(failed) == len(results):
            raise failed[0]
        added = []
        with self.lock:
            for (k, raw), r in zip(todo, results):
                if isinstance(r, ReadError):
                    continue
                row = _row(k, r["fields"])
                status = "unreviewed" if row and self._add(onto, row) else "unrecognised"
                row = row or {"en": "", "allergens": "", "note": "", **{c: "" for c in COLUMNS}}
                self.db.execute(
                    "INSERT OR IGNORE INTO ingredients VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,1,?,?)",
                    (k, raw, row["en"], row["kind"], row["allergens"], row["animal"],
                     *(row[c] for c in COLUMNS[2:]), row["note"], status, model, _now(),
                     json.dumps(r["sources"], ensure_ascii=False), r["findings"]))
                if status == "unreviewed":
                    added.append(k)
            self.db.commit()
        secs = max(r["seconds"] for r in results if not isinstance(r, ReadError))
        print(f"described {len(todo)} ingredient(s) in {secs} s: {len(added)} learned, "
              f"{len(failed)} failed", flush=True)
        return added

    def entries(self, onto: Ontology, keys) -> Dict[str, list]:
        """[English name, note] for the learned keys among `keys` (the web's meta lacks them)."""
        return {k: [onto.index[k].en, onto.index[k].note] for k in keys if k in self.keys}
