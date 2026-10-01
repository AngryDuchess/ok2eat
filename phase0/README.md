# Phase 0: Data Ingestion & Parser Development

The foundation for the food ingredient parser and ontology.

## Structure

```
phase0/
├── data/
│   └── fooddb.db              (SQLite database, auto-created)
├── src/
│   ├── db.py                  Schema and database ops
│   ├── importer.py            Load standard nutrition data
│   ├── api_puller.py          Fetch ingredients from MFDS APIs
│   ├── parser.py              Tokenize and classify ingredient strings
│   └── phase0_main.py         Orchestration & reporting
├── .env.example               Environment variable template
├── requirements.txt           Python dependencies
└── README.md                  (this file)
```

## Setup

1. **Install dependencies:**
   ```bash
   pip install -r requirements.txt
   ```

2. **Configure API keys:**
   ```bash
   cp .env.example .env
   ```
   Then edit `.env` and add your `DATA_GO_KR_KEY` from https://www.data.go.kr

3. **Run Phase 0:**
   ```bash
   # Dry run (data already loaded)
   python -m src.phase0_main 0
   
   # Fetch ingredients for 100 products
   python -m src.phase0_main 100
   
   # Fetch ingredients for 1,000 products (takes ~10 min with rate limiting)
   python -m src.phase0_main 1000
   ```

## What you get

### Current state
- **32,184 products** in SQLite from the standard nutrition data
- **All have 품목제조보고번호** (100%) — the key to fetch ingredients
- **Parser ready** to tokenize raw material strings

### After fetching ingredients
- **원재료명** (ingredient lists) for each product
- **Token stream** classified as: ingredient, additive_class, origin, qualifier
- **Flags** for: animal-derived, alcohol, dairy

## API Rate Limits

- **data.go.kr**: 10,000 calls/day (개발계정)
- **During 06:00–19:00**: Limited to 300 calls/day
- **During 19:00–06:00**: Full 10,000 available

Best practice: run large fetches overnight.

## Next Steps (Weeks 6–7)

1. Fetch ingredients for ~1,000 products (representative sample)
2. Manually verify parser accuracy on ~50 examples
3. Measure coverage: % of products with usable ingredient data
4. Build the ontology: map tokens → dietary restrictions
5. **Present the schema and data quality metrics** for 모방불가능성 weeks

## Key Files

- `fooddb.db` – SQLite database (auto-created)
  - `products` – 32k+ food items with metadata
  - `raw_materials` – Ingredients (fetched from API)
  - `ingredient_tokens` – Parsed tokens
  - `allergen_mappings` – Allergen classification

- `parser.py` – Core logic
  - `tokenize(원재료명)` → [(token, type), ...]
  - `has_animal_derived()`, `has_alcohol()`
  - Expandable for 할랄, 채식 detection

## Example Usage

```python
from src.parser import tokenize, has_animal_derived, has_alcohol

rawmtrl = "정제수, 밀가루(밀:미국산), 설탕, 유화제(대두레시틴)"
tokens = tokenize(rawmtrl)

for token, token_type in tokens:
    print(f"{token} ({token_type})")
    
# Output:
# 정제수 (ingredient)
# 밀가루 (ingredient)
# 밀 (ingredient)
# 미국산 (origin)
# 설탕 (ingredient)
# 유화제 (additive_class)
# 대두레시틴 (ingredient)

print(has_animal_derived(tokens))  # False
print(has_alcohol(tokens))  # False
```

## Troubleshooting

**"DATA_GO_KR_KEY not set"**
→ Add your key to `.env` and save before running

**"No products with 원재료명"**
→ Run `python -m src.phase0_main 100` to fetch data (takes a few min)

**Parser returning strange tokens**
→ This is expected! The raw data is messy. Documenting the hard cases is the point.

---

Generated: 2026-09-30 | Prof. 차완규, 기업가정신과 창업 | Hamida's startup project
