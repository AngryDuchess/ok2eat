"""Local assess service (Phase 4): label text → the web app's product shape.

    python -m src.serve              # http://127.0.0.1:8765
    python -m src.serve --port 9000
    python -m src.serve --fixtures   # write web/tests/fixtures/label_cases.json and exit

POST /assess  {"text": "<label text or ingredient list>"}
    → {"label":   {"ingredients", "declared", "declaredRaw", "crossContact", "reportNumbers"},
       "product": {"id": "label", "source": "label", "ingredients", "items", "reasons", …},
       "entries": {key: [English name, note]}}   ingredients learned at runtime (below)

The product is encoded like reports.db's (export.product_json with its own
reason list), so web/lib/verdict.ts judges it unchanged: Python stays the only
parser. Items from the allergen declaration carry "d": 1. Shared-facility
statements are returned as text only and never assessed.
POST /read    {"images": ["<base64 JPEG>", …]}   (all shots of one package)
    → {"read": {"fields", "seconds", "cached"}, "text", "label", "product"}
    Gemini transcribes the photos (src.label_vision, the benchmarked prompt);
    the transcription is rebuilt as label text and assessed exactly like
    /assess, so the rules decide, never the model. Answers are kept in memory
    by photo hash, so the same photo isn't sent twice. 502 {"error": "busy"}
    when the model is overloaded or doesn't answer within READ_BUDGET seconds;
    502 {"error": "model"} when it can't be reached, refuses the photos, or no
    key is set (pipeline/.env GEMINI_API_KEY).
Ingredients the ontology doesn't know are described by the model and learned
(src.learn, web/data/learned.db) before the verdict, within LEARN_BUDGET seconds;
if that fails they stay gaps. `entries` gives the web their names and notes, which
the app's meta doesn't have.
POST /check   {"images": [...], "fields": {product_name, maker, barcode, ingredients, allergen_box}}
    → {"same_package", "flags": [{field, read, printed, problem}], "recommendation", "reason", "seconds"}
    A second look at a saved read for the reviewer (src.check); 502 as for /read.
GET  /learned → {"pending": [rows], "reviewed": [rows]}   learned.db, for /review
POST /learned {"key", "action": "confirm" | "reject", "values"?: {en, kind, allergens: [..], animal,
    pork, alcohol, vegetarian, vegan, halal, note}} → {"ok": true}; 400 {"error"} for a bad value.
    Applied to the running ontology at once, so the next scan uses it.
POST /names   {"name", "maker", "category", "terms": [Korean ingredient names]}
    → {"name", "maker", "category", "terms": {ko: en}}   English for the results page
    (src.names: cached in web/data/names.db, the model only for what's new); 502 as for /read.
GET /health → {"ok": true}

Label text exists only at scan time, which is why this runs live (the rest of
the app reads precomputed results). It binds to localhost; the Next server
forwards to it (web/app/api/assess, web/app/api/read).
"""
import argparse
import base64
import binascii
import hashlib
import io
import json
import threading
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from src.check import check_read
from src.export import (FIXTURE_PROFILES, FIXTURES, Tables, meta, product_json, profile_json,
                        verdict_json)
from src.judge import ALL_RULES, aggregate
from src.label import assess_label, read_label, unknown_items
from src.label_vision import ReadError, api_key, as_label_text, jpeg_b64, read_images
from src.learn import Learned
from src.names import Names
from src.ontology import Ontology

MAX_BODY = 64 * 1024
MAX_READ_BODY = 24 * 1024 * 1024  # a few phone photos, already scaled down in the browser
MAX_IMAGES = 6
LONG_SIDE = 2400                  # as in the benchmark (label_vision --long-side)
MODEL = "gemini-3.8-flash"        # benchmarked 2026-10-23: 22/22 products right
READ_BUDGET = 120                 # seconds per /read, retries included; web/app/api/read waits longer
LEARN_BUDGET = 40                 # seconds to describe unknown ingredients; web/app/api/assess waits longer
ONTO = Ontology()
READS: OrderedDict[str, dict] = OrderedDict()  # photo hash → read, newest last
READS_LOCK = threading.Lock()
LEARNED: Learned | None = None    # set when serving; fixtures use the ontology alone
NAMES: Names | None = None
NAMES_BUDGET = 20                 # seconds for /names
# Parity cases for web/tests/label.test.ts. The first is 얼큰한너구리: its allergen
# line and report numbers as printed on the package, the ingredient list shortened.
FIXTURE_TEXTS = [
    """원재료명 : 소맥분(밀:미국산, 호주산), 팜유(말레이시아산), 감자전분(덴마크산),
변성전분, 정제소금, 해물페이스트, 복합조미식품, 소스류, 기타가공품
계란, 우유, 대두, 밀, 게, 새우, 돼지고기, 쇠고기, 오징어, 조개류(홍합 포함) 함유
이 제품은 메밀, 땅콩, 고등어, 토마토, 닭고기, 복숭아를 사용한 제품과 같은 제조시설에서 제조하고 있습니다.
품목보고번호 : 19760342001153(안양), 198603600072(안성), 2001054954178(구미), 19720154001107(부산)
내용량 : 120 g""",
    "정제수, 설탕, 젤라틴, 주정, 혼합제제, 정제소금, 우유, 대두 함유",
    "원재료명: 정제수, 설탕, 천연향료\n알레르기 유발물질: 우유, 쇠고기",
    "정제수, 백설탕, 구연산",
]


def learn_unknowns(read) -> bool:
    """Has the model describe the ingredients the ontology can't resolve; True if any were learned."""
    unknown = unknown_items(read, ONTO)
    if not unknown or LEARNED is None:
        return False
    try:
        return bool(LEARNED.describe(unknown, read.ingredients, ONTO, api_key(), LEARN_BUDGET))
    except ReadError as e:
        print(f"describing unknown ingredients failed: {e}", flush=True)
        return False


def assess_text(text: str) -> dict:
    read = read_label(text)
    learn_unknowns(read)
    la = assess_label(read, ALL_RULES, ONTO)
    tables = Tables()
    product = product_json("label", "", "", "", read.ingredients, la.items, tables)
    for it in product["items"][la.declared_from:]:
        it["d"] = 1
    product["source"] = "label"
    product["reasons"] = list(tables.reasons)
    return {
        "label": {"ingredients": read.ingredients, "declared": read.declared,
                  "declaredRaw": read.declared_raw, "crossContact": read.cross_contact,
                  "reportNumbers": read.report_numbers},
        "product": product,
        "entries": LEARNED.entries(ONTO, {m[0] for it in product["items"] for m in it.get("m", [])})
        if LEARNED else {},
    }


def read_photos(images: list[bytes], model: str) -> dict:
    """Photos of one package → transcribed fields (cached by content)."""
    key = hashlib.sha256(b"".join(hashlib.sha256(b).digest() for b in images) + model.encode()).hexdigest()
    with READS_LOCK:
        if key in READS:
            READS.move_to_end(key)
            return {**READS[key], "cached": True}
    jpegs = [jpeg_b64(io.BytesIO(b), LONG_SIDE) for b in images]  # re-encode: checks they are images
    r = read_images(jpegs, model, api_key(), budget=READ_BUDGET)
    out = {"fields": r["fields"], "seconds": r["seconds"]}
    with READS_LOCK:
        READS[key] = out
        while len(READS) > 100:
            READS.popitem(last=False)
    return {**out, "cached": False}


def decode_images(body: dict) -> list[bytes] | str:
    """The request's images as bytes, or an error message."""
    images = body.get("images") if isinstance(body, dict) else None
    if not isinstance(images, list) or not images or not all(isinstance(i, str) for i in images):
        return 'expected JSON {"images": ["<base64 JPEG>", …]}'
    if len(images) > MAX_IMAGES:
        return f"at most {MAX_IMAGES} photos"
    try:
        return [base64.b64decode(i.split(",", 1)[-1], validate=True) for i in images]
    except (binascii.Error, ValueError):
        return "images must be base64"


class Handler(BaseHTTPRequestHandler):
    model = MODEL

    def _send(self, status: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        try:
            self.wfile.write(data)
        except ConnectionError:  # the web server stopped waiting
            print(f"{self.address_string()} left before the answer ({status})", flush=True)

    def do_GET(self):
        if self.path == "/health":
            self._send(200, {"ok": True})
        elif self.path == "/learned" and LEARNED is not None:
            self._send(200, LEARNED.queue())
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):
        if self.path == "/read":
            return self._read()
        if self.path == "/check":
            return self._check()
        if self.path == "/learned":
            return self._learned()
        if self.path == "/names":
            return self._names()
        if self.path != "/assess":
            return self._send(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_BODY:
            return self._send(413 if n else 400, {"error": "body must be 1 byte to 64 KB"})
        try:
            text = json.loads(self.rfile.read(n)).get("text")
        except (ValueError, AttributeError):
            return self._send(400, {"error": "expected JSON {\"text\": …}"})
        if not isinstance(text, str) or not text.strip():
            return self._send(400, {"error": "text is empty"})
        self._send(200, assess_text(text))

    def _read(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_READ_BODY:
            return self._send(413 if n else 400, {"error": f"body must be 1 byte to {MAX_READ_BODY >> 20} MB"})
        try:
            images = decode_images(json.loads(self.rfile.read(n)))
        except ValueError:
            images = "expected JSON"
        if isinstance(images, str):
            return self._send(400, {"error": images})
        try:
            read = read_photos(images, self.model)
        except ReadError as e:
            print(f"read failed: {e}", flush=True)
            return self._send(502, {"error": "busy" if e.busy else "model", "detail": str(e)[:300]})
        except OSError:  # PIL: not an image
            return self._send(400, {"error": "images must be JPEG or PNG photos"})
        text = as_label_text(read["fields"])
        self._send(200, {"read": read, "text": text, **assess_text(text)})

    def _check(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_READ_BODY:
            return self._send(413 if n else 400, {"error": f"body must be 1 byte to {MAX_READ_BODY >> 20} MB"})
        try:
            body = json.loads(self.rfile.read(n))
        except ValueError:
            body = None
        images = decode_images(body)
        if isinstance(images, str) or not isinstance(body.get("fields"), dict):
            return self._send(400, {"error": images if isinstance(images, str) else "expected fields"})
        try:
            jpegs = [jpeg_b64(io.BytesIO(b), LONG_SIDE) for b in images]
            out = check_read(jpegs, body["fields"], self.model, api_key(), READ_BUDGET)
        except ReadError as e:
            print(f"check failed: {e}", flush=True)
            return self._send(502, {"error": "busy" if e.busy else "model", "detail": str(e)[:300]})
        except OSError:
            return self._send(400, {"error": "images must be JPEG or PNG photos"})
        self._send(200, out)

    def _learned(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_BODY or LEARNED is None:
            return self._send(400, {"error": "body must be 1 byte to 64 KB"})
        try:
            body = json.loads(self.rfile.read(n))
            key, action, values = body["key"], body["action"], body.get("values")
        except (ValueError, KeyError, TypeError):
            return self._send(400, {"error": 'expected JSON {"key", "action"}'})
        if not isinstance(key, str) or (values is not None and not isinstance(values, dict)):
            return self._send(400, {"error": "bad key or values"})
        error = LEARNED.review(ONTO, key, action, values)
        self._send(400 if error else 200, {"error": error} if error else {"ok": True})

    def _names(self):
        n = int(self.headers.get("Content-Length") or 0)
        if not 0 < n <= MAX_BODY or NAMES is None:
            return self._send(400, {"error": "body must be 1 byte to 64 KB"})
        try:
            body = json.loads(self.rfile.read(n))
            strs = [body.get(k, "") for k in ("name", "maker", "category")]
            terms = body.get("terms", [])
        except (ValueError, AttributeError):
            return self._send(400, {"error": "expected JSON {name, maker, category, terms}"})
        if not all(isinstance(x, str) for x in strs) or not isinstance(terms, list)                 or not all(isinstance(t, str) for t in terms):
            return self._send(400, {"error": "name, maker, category must be text; terms a list of text"})
        try:
            self._send(200, NAMES.english(*strs, terms, api_key(), NAMES_BUDGET))
        except ReadError as e:
            print(f"names failed: {e}", flush=True)
            self._send(502, {"error": "busy" if e.busy else "model"})

    def log_message(self, fmt, *args):      # one short line per request
        print(f"{self.address_string()} {fmt % args}", flush=True)


def write_fixtures():
    cases = []
    for text in FIXTURE_TEXTS:
        out = assess_text(text)
        la = assess_label(read_label(text), ALL_RULES, ONTO)
        for p in FIXTURE_PROFILES:
            cases.append({"text": text, "label": out["label"], "product": out["product"],
                          "profile": profile_json(p), "verdict": verdict_json(aggregate(la.items, p))})
    path = FIXTURES / "label_cases.json"
    path.write_text(json.dumps({"meta": meta(Tables(), ONTO, 0), "cases": cases},
                               ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"written {path} ({len(cases)} cases)")


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--model", default=MODEL, help="Gemini model for /read")
    ap.add_argument("--fixtures", action="store_true", help="write the web parity fixtures and exit")
    args = ap.parse_args()
    if args.fixtures:
        return write_fixtures()
    port = args.port
    Handler.model = args.model
    global LEARNED, NAMES
    LEARNED = Learned()
    NAMES = Names()
    print(f"{LEARNED.load_into(ONTO)} learned ingredient(s) loaded", flush=True)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"assess service on http://127.0.0.1:{port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
