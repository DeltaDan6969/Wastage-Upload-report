# Floorlight wastage report upload

A web page where store staff upload the back office **Stock Adjustments & Wastage Detail Report** (PDF)
to Floorlight. Floorlight then shows the wastage dashboard, flags and history in the app.

## Using it

1. Open the page and sign in with a Floorlight login: the store's email and password,
   or a staff member's own login if they have one. Any member of the store can upload; no manager is needed.
2. Drop the report PDF in the box (or tap to choose it).
3. Check the summary (days, lines, wastage total, lines left out) and press **Send to Floorlight**.

- Products whose names start with the store's leave-out words (OW to start with) are not sent.
  Managers change the list in the app: Admin → Wastage → Settings.
- Sending the same report twice, or reports with overlapping days, is fine: every line has a key
  (document, product, day, reason, quantity, cost) and lines already in Floorlight are skipped.
- The PDF is read in the browser. Only the report lines are sent; the file itself is not uploaded.

## How it works

- `index.html`, `css/site.css`, `js/app.js`: the page. Signs in with Supabase Auth and calls
  `waste_upload_info(p_store)` and `waste_upload(p_store, p_name, p_lines, p_reasons)` (at most 2000 lines a call).
- `js/report.js`: reads the PDF text with pdf.js and turns it into lines. Works in Node too, for testing.
- `vendor/pdfjs/`: pdf.js 4.10.38 (Mozilla, Apache 2.0).
- The Supabase publishable key in `js/app.js` is meant to be public. Never put a secret key in this repo.
  The database functions live in the Floorlight iOS repo: `supabase/migrations/20261229_wastage.sql`.

## Hosting

GitHub Pages: Settings → Pages → Deploy from a branch → `main` / root.
Don't commit report PDFs or store data to this repo.
