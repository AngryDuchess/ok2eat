# web

The Next.js app for OK2Eat: set a dietary profile, scan a barcode or photograph
an ingredient label, see the verdict with the reasons. Made for phones; a
desktop browser is asked to open the site on a phone.
A small Node server: API routes read `data/app.db`, which the Python pipeline builds.

## Run

```bash
npm install
npm run dev          # http://localhost:3000
npm test             # parity with the Python decision engine, barcode rules
npm run build && npm start   # production server; this is how to run the demo (works offline)
```

The camera needs https or localhost, so `http://<laptop-ip>:3000` can't scan on a
phone. Use `npm run dev:https` instead: it makes a self-signed certificate for the
laptop's current LAN addresses (`certificates/`, gitignored) and prints the
`https://<ip>:3000` address to open. The phone warns about the certificate once
(Advanced → Proceed). Typing the barcode number works without a camera.

**Label text (`/label`)** needs the Python assess service as well, because the
parser exists only in Python:

```bash
cd ../pipeline && python -m src.serve    # http://127.0.0.1:8765; ASSESS_URL overrides it
```

`app/api/assess` forwards the text to it and looks up any printed 품목보고번호. If the
service isn't running, the page says how to start it. After a parser or ontology
change, rewrite the parity fixtures with `python -m src.serve --fixtures`
(`tests/label.test.ts`).

## Data

`data/app.db` and `tests/fixtures` are generated, not hand-edited, and `app.db` is
gitignored (about 80 MB). Rebuild after any parser, ontology, rule or data change:

```bash
cd ../pipeline
python -m src.export     # needs pipeline/data/fooddb.db; stop the web server first on Windows
```

- `products`: about 75k products a barcode reaches (C002/C006 reports and 푸드QR labels)
  plus the consumer index, each with its precomputed rule results
- `names`: every known product name and maker, for search
- `barcodes`: barcode → product, from I2570, C005 and 푸드QR
- `meta`: shared tables (rules, reasons, ontology names and notes, caveat texts)

Optional, for the barcode-miss flow: `data/reports.db` holds every C002/C006 record
(about 1.6M, ~1 GB, gitignored), so a 품목보고번호 typed from a package or a name search
finds products no barcode reaches. Without it those searches use `app.db` only.

```bash
python -m src.export --reports   # about an hour; stop the web server first on Windows
```

`data/links.db` is written by the app itself (gitignored): barcode → product links that
shoppers make when a scan misses, and the barcodes that missed. Only the barcode, the
product, how it was matched and when are stored. Links are "unconfirmed" until the
reviewer confirms or rejects them at `/review`, which opens on `localhost` only, or
anywhere with `REVIEW_TOKEN` set in `.env.local`.

## How a verdict is made

Python checks every ingredient against every rule once (`judge.assess`), which
doesn't depend on the profile. `lib/verdict.ts` keeps the rules the user's
profile turns on and takes the worst, mirroring `judge.aggregate`.
`tests/verdict.test.ts` checks it against 2,700 `judge()` results (300 products
× 9 profiles). There is no parser in JavaScript.

## Notes

- A scan opens `/product?code=…`; `lib/resolve.ts` groups the records a barcode reaches
  into products and asks the user only when different products give different verdicts.
  A barcode we don't know goes to `/label?code=…`, where the shopper photographs the
  label instead; that read is kept for the reviewer (`lib/server/scans.ts`).
- The scanner uses the browser's BarcodeDetector where available, else `barcode-detector`
  (zxing-wasm). `scripts/copy-zxing.mjs` copies the decoder to `public/zxing` before
  dev and build, so scanning needs no CDN.
- Server code lives in `lib/server/` and uses Node's built-in `node:sqlite` (Node 22.13+).
- UI text lives in `lib/strings.ts`; reasons and caveats come from the pipeline.
- The profile is stored in `localStorage` only.
