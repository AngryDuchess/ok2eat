# OK2Eat

A phone web app that tells international students in Korea whether a packaged
food fits their diet. Set a profile (halal, no pork, no alcohol, vegetarian,
vegan, allergens), scan a barcode or photograph the Korean ingredient label,
and get a verdict with the ingredients behind it.

![OK2Eat home screen and an Avoid result](docs/ok2eat.jpg)

Korean labels are hard to read even with a translator app: ingredient lists are
long, nested and full of category names (혼합제제, 향료, 유화제) that hide what
is inside. OK2Eat reads the list for you and says which ingredients conflict
with your profile, which ones might, and which it could not assess.

## What it does

- **Barcode scan**: looks the product up in about 80,000 products built from
  the manufacturers' ingredient reports to Korea's Ministry of Food and Drug
  Safety (MFDS).
- **Label photo**: for products the data does not reach, photograph the back
  of the package. The label text is transcribed, then judged by the same rules.
  The allergen box (`…함유`), shared-facility lines and the printed report
  number are read separately.
- **Four verdicts**, worst first:

  | Verdict | Meaning |
  | --- | --- |
  | 회피 Avoid | The label text itself names a conflict (돼지고기 for a no-pork profile). |
  | 주의 Caution | A recognised ingredient may conflict, but its source is not stated (젤라틴, 쇼트닝). |
  | 확인 불가 Unable to verify | No conflict found, but at least one ingredient could not be assessed. |
  | 안전 Safe | Every ingredient was assessed and none conflicts. |

  ![Avoid, Caution and Safe results](docs/verdicts.jpg)

- **It states what is in the product; it does not certify.** "Safe" for a halal
  profile means no conflicting ingredient was found in the listed ingredients.
  It is not a halal certificate.

## How it works

```text
MFDS / data.go.kr open data
        │  pipeline/ (Python, offline)
        ▼
ingredient string ──► parser ──► ontology ──► rules ──► web/data/app.db
                                                              │
barcode scan ─────────────────────────────────────────────────┤  web/ (Next.js)
label photo ──► transcription ──► same parser and rules ──────┤
                                                              ▼
                                            your profile ──► verdict
```

- **Parser** (`pipeline/src/parser.py`): turns a raw 원재료명 string into
  items, handling nested brackets, alternatives, origin notes and allergen
  declarations. Every item keeps its raw text, so each verdict can be traced
  to the words on the label.
- **Ontology** (`pipeline/ontology/`): 299 ingredient entries with dietary
  attributes, plus 66 risk roots that catch a known source inside an unknown
  name (돼지지방 contains 돼지). Values are deliberately not booleans:
  "possible", "uncertain" and "source-dependent" are kept as they are.
- **Rules** (`pipeline/src/judge.py`): each ingredient is checked against
  every rule once, independent of any profile. The app keeps the rules your
  profile turns on and takes the worst result (`web/lib/verdict.ts`). A parity
  test keeps the TypeScript side identical to the Python engine. There is no
  parser in JavaScript.
- **Models read; rules decide.** A vision model transcribes label photos and
  describes ingredients the ontology does not know. It never gives a verdict.


https://github.com/user-attachments/assets/18932084-b671-4144-8016-65d1d8154c66

<img width="2880" height="2160" alt="ok2eat-duo" src="https://github.com/user-attachments/assets/fc26b843-35a3-43be-8dad-392d34de322d" />


https://github.com/user-attachments/assets/3be17878-3d92-42b5-a454-f70684c1fb9c


## Label reading benchmark

Three readers were scored on photos of 22 real products against a truth file
(`label_photos/truth.json`, scorer `pipeline/src/label_bench.py`). The truth
file was drafted from the photos and then checked against the packages;
products 15 to 22 have not had that check yet. Recall on each field:

| Reader | Allergen box | Shared-facility items | Report numbers |
| --- | --- | --- | --- |
| Gemini 3.8 Flash | 48/48 | 105/105 | 18/18 |
| Gemini 3.5 Flash-Lite | 39/48 | 77/105 | 9/18 |
| PaddleOCR-VL | 33/48 | 69/105 | 15/18 |

The cached reads are in `label_photos/reads/`, so the scores can be reproduced
without the photos or an API key:

```bash
cd pipeline
python -m src.label_bench ../label_photos/reads/gemini_gemini-3.8-flash_texts.json
```

## Repository layout

| Path | What it is |
| --- | --- |
| [`pipeline/`](pipeline/README.md) | Python: data pulls, parser, ontology, decision engine, export, and the local service that reads label text and photos. |
| [`web/`](web/README.md) | Next.js app: scanner, profile, results, and the reviewer page. |
| [`label_photos/`](label_photos/README.md) | Benchmark truth file and cached reads. The photos themselves are not published. |

## Running it

You need Python 3 (developed on 3.14) and Node 22.13 or newer. The app reads a SQLite
file that the pipeline builds from MFDS data, and that data is not in the
repository, so a full setup has three parts:

1. **Get the data.** Request API keys from 식품안전나라 and data.go.kr, put
   them in `pipeline/.env`, and run the pulls described in
   [`pipeline/README.md`](pipeline/README.md). The MFDS API allows a limited
   number of calls per hour, so the full pull takes days.
2. **Build the app database.** `python -m src.export` in `pipeline/` writes
   `web/data/app.db`.
3. **Run the app.** `npm install && npm run dev:https` in `web/`, and for
   label photos also `python -m src.serve` in `pipeline/` with a
   `GEMINI_API_KEY`. Details are in [`web/README.md`](web/README.md).

The pipeline's tests need none of this:

```bash
cd pipeline
python -m pip install -r requirements.txt
python -m unittest discover -s tests -t .
```

## Deploying

The `Dockerfile` builds one container that runs the Next.js server and the
label service together. `web/data/app.db` must exist locally, because it is
copied into the image. Everything the app writes (kept scans, barcode links,
caches) goes to `/data`, which should be a persistent volume. `fly.toml` is a
ready configuration for Fly.io:

```bash
fly launch --copy-config --no-deploy      # pick an app name
fly secrets set GEMINI_API_KEY=... REVIEW_TOKEN=...
fly deploy
```

`RATE_LIMIT=1` (set in `fly.toml`) caps the routes that call the model, per
address and per day (`web/lib/server/limit.ts`).

## Status

Built in autumn 2026 as a one-person semester project. It runs locally and is
not deployed. The ontology values are drafts that have not been reviewed by a
dietitian or a halal authority, so treat verdicts as a reading aid and check
the package when it matters.

## Data sources

Product and ingredient data come from open data published by the Ministry of
Food and Drug Safety (식품안전나라 open API: C002, C005, C006, I2570) and
data.go.kr (푸드QR). Each dataset has its own terms of use.
