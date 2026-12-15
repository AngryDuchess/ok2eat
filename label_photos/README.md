# label_photos

The label-reading benchmark: 22 real Korean packaged foods, photographed in
41 shots.

- `truth.json`: what each label says (allergen box, shared-facility items,
  report numbers, ingredient list) and which photos belong to each product.
  It was drafted from the photos and checked against the packages; products
  15 to 22 have not had that check yet.
- `reads/`: what each reader returned for each photo, cached, with the scripts
  that produced the classic OCR reads.

The photos (`Image_*.jpg`) are not in the repository. Scoring does not need
them, because it compares the cached reads with the truth file:

```bash
cd ../pipeline
python -m src.label_bench ../label_photos/reads/gemini_gemini-3.8-flash_texts.json
```

Reading the photos again (`python -m src.label_vision`,
`python -m src.label_paddlevl`) does need them, in this folder under the file
names listed in `truth.json`.
