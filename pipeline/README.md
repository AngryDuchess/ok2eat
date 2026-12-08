# pipeline

Offline Python data pipeline for the food ingredient checker. It pulls Korean
public food data, parses ingredient lists, maps them to a dietary ontology and
judges them against a user profile. The Next.js app ships its output as data;
this is not a live server.

## Structure

```text
pipeline/
├── data/fooddb.db          SQLite database (324 MB, gitignored; C002 pull complete)
├── ontology/
│   ├── ingredients_v1.csv  ingredient entries with dietary attributes (draft values)
│   └── roots_v1.csv        risk roots found inside unknown names (돼지, 우유, 밀…)
├── src/
│   ├── db.py               SQLite schema and connection
│   ├── importer.py         imports the 15100066 standard data into `products`
│   ├── api_puller.py       C002 client (resumable bulk pull, single lookup)
│   ├── parser.py           원재료명 string → Items (nested, alternatives, origin, notes)
│   ├── ontology.py         resolves Items to ontology entries
│   ├── judge.py            profile × Items → 회피 / 주의 / 확인 불가 / 안전
│   ├── coverage.py         ontology coverage report
│   ├── verdicts.py         verdict distribution per profile
│   ├── export.py           data for the web app (../web/public/data)
│   └── report.py           data report: product index, C002 coverage, sample parses
├── tests/                  unittest suite
├── .env.example            API key template
└── requirements.txt
```

## Setup

From `pipeline/`, with your virtual environment active, run the following commands.

```bash
python -m pip install -r requirements.txt
cp .env.example .env        # add FOOD_SAFETY_KEY / DATA_GO_KR_KEY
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
python -m src.export                        # regenerate ../web/public/data
python -m src.api_puller lookup <품목제조보고번호>
```

The C002 bulk pull (`python -m src.api_puller bulk`) is complete. Do not re-run it.

## Using the engine

```python
from src.judge import Profile, judge_text

v = judge_text(Profile(halal=True), "돼지고기, 젤라틴, 정제수")
v.overall            # '회피'
for f in v.findings:  # one per ingredient, worst first, with rule, reason and match
    print(f.severity, f.raw, [h.reason for h in f.hits])
```

`안전` means no conflicting ingredient was found in the listed ingredients. It is
never a halal certification. Verdict rules and design decisions are in
`../PROJECT_CONTEXT.md` (§1, §9).
