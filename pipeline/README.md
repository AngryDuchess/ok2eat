# pipeline

The Python side of OK2Eat. It pulls Korean public food data, parses ingredient
lists, maps them to a dietary ontology and judges them against a user profile.
The Next.js app in `../web` reads its output (`web/data/app.db`). One small
service, `src.serve`, runs next to the app to judge label text and photos,
because the parser exists only in Python.

## Structure

```text
pipeline/
├── data/fooddb.db          SQLite database built by the pulls (gitignored)
├── ontology/
│   ├── ingredients_v1.csv  ingredient entries with dietary attributes (draft values)
│   └── roots_v1.csv        risk roots found inside unknown names (돼지, 우유, 밀…)
├── src/
│   ├── db.py               SQLite schema and connection
│   ├── importer.py         imports the 15100066 standard data into `products`
│   ├── api_puller.py       C002/C006 client (resumable bulk pull, single lookup)
│   ├── barcode_puller.py   barcode → report number sources (I2570, C005, 푸드QR)
│   ├── parser.py           원재료명 string → Items (nested, alternatives, origin, notes)
│   ├── ontology.py         resolves Items to ontology entries
│   ├── judge.py            profile × Items → 회피 / 주의 / 확인 불가 / 안전
│   ├── coverage.py         ontology coverage report
│   ├── verdicts.py         verdict distribution per profile
│   ├── export.py           builds ../web/data/app.db and the web test fixtures
│   ├── report.py           data report: product index, C002 coverage, sample parses
│   ├── label.py            label text → ingredient list, allergen box, report numbers
│   ├── serve.py            local service for the web app: label text and photos → verdict data
│   ├── label_vision.py     reads label photos with Gemini
│   ├── learn.py            describes ingredients the ontology doesn't know (reviewed before use)
│   ├── names.py            English names for products and ingredients
│   ├── check.py            second look at a saved label read, for the reviewer
│   ├── label_bench.py      scores label readers against ../label_photos/truth.json
│   └── label_paddlevl.py   reads label photos with PaddleOCR-VL (benchmark only)
├── tests/                  unittest suite
├── .env.example            API key template
└── requirements.txt
```

## Setup

From `pipeline/`, with your virtual environment active, run the following commands.

```bash
python -m pip install -r requirements.txt
cp .env.example .env        # add FOOD_SAFETY_KEY / DATA_GO_KR_KEY / GEMINI_API_KEY
```

On Windows, set `PYTHONIOENCODING=utf-8` before running anything.

## Commands

Run from `pipeline/`:

```bash
python -m unittest discover -s tests -t .   # tests
python -m src.judge "정제수, 설탕, 젤라틴"    # judge one label (halal profile)
python -m src.verdicts --top 15             # verdicts per profile (~10 s)
python -m src.coverage --top 50             # ontology coverage (a few minutes)
python -m src.report                        # data report
python -m src.export                        # rebuild ../web/data/app.db
python -m src.serve                         # label service for the web app (127.0.0.1:8765)
python -m src.api_puller lookup <품목제조보고번호>
```

Only the tests, `src.judge` and `src.label_bench` work on a fresh clone. The
other commands need `data/fooddb.db`, which the bulk pulls build
(`python -m src.api_puller bulk`, `python -m src.barcode_puller …`). The pulls
are resumable; the MFDS API limits calls per hour, so a full pull takes days.

## Using the engine

```python
from src.judge import Profile, judge_text

v = judge_text(Profile(halal=True), "돼지고기, 젤라틴, 정제수")
v.overall            # '회피'
for f in v.findings:  # one per ingredient, worst first, with rule, reason and match
    print(f.severity, f.raw, [h.reason for h in f.hits])
```

`안전` means no conflicting ingredient was found in the listed ingredients. It is
never a halal certification.

## Verdicts

- **회피 (Avoid)**: the ingredient text itself shows a conflict with an active
  restriction (돼지고기, 돈육, 라드 for a no-pork profile).
- **주의 (Caution)**: a recognised ingredient may conflict, but the label doesn't
  state its source (젤라틴, 쇼트닝, some 유화제).
- **확인 불가 (Unable to verify)**: no conflict found, but at least one ingredient
  could not be assessed: not recognised, only a risk root recognised, or a bare
  category name (혼합제제, 소스, 기타가공품).
- **안전 (Safe)**: every item was assessed and none conflicts.

Priority is 회피 > 주의 > 확인 불가 > 안전. Profile rules: `halal` includes pork
avoidance; `vegan` includes `vegetarian`; 주정 is 회피 for `avoid_alcohol` and
주의 for `halal`. A mixture whose components are listed in brackets is judged by
those components; only a bare category name is a gap.
