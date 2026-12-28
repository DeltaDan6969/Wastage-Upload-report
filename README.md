# Floorlight store tools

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

## Promo book (`promo.html`)

Sign in the same way, then drop the month's promo book PDF (large files are fine). The page reads it on the device
(`js/promo-book.js`) and shows what Floorlight will add before anything is sent:

- set-up of ends, stands and floor stacks on the store's set-up day (Tuesday by default; mid-week changes on the
  set-up day before them), with a stock check the Friday before;
- printing the SELs (set-up day) and changing them the morning of each change, section by section;
- one-week specials and active sells: on the morning they start, off the evening they end (before closing);
- every other dated ticket comes down the evening of its "Display until" date.

The store's settings are on the same screen: set-up weekday, its size in the floor stack table, aisle fins, and
the ends and stands it doesn't use (saved for next month; only an owner or manager login can change them).
"Send to Floorlight" calls `promo_settings_set`, `promo_plan_save` (sending the same book again replaces it and keeps
what's ticked) and `promo_picture_save` for each picture cut from the book, then sends the text of each page
(`promo_book_begin/page/finish`) so the reader can be checked against new layouts. The PDF file itself is not uploaded.

## How it works

- `index.html`, `css/site.css`, `js/app.js`: the page. Signs in with Supabase Auth and calls
  `waste_upload_info(p_store)` and `waste_upload(p_store, p_name, p_lines, p_reasons)` (at most 2000 lines a call).
- `js/report.js`: reads the PDF text with pdf.js and turns it into lines. Works in Node too, for testing.
- `vendor/pdfjs/`: pdf.js 4.10.38 (Mozilla, Apache 2.0).
- The Supabase publishable key in `js/app.js` is meant to be public. Never put a secret key in this repo.
  The database functions live in the Floorlight iOS repo: `supabase/migrations/20261229_wastage.sql`.

## Hosting

GitHub Pages: Settings → Pages → Deploy from a branch → `main` / root.
Don't commit report PDFs, promo books or store data to this repo.

## Menu

After signing in (and picking a store, if the login has more than one) the main page shows a menu: **Upload wastage
report**, **Upload promo book** and **Shelf labels**. The store picked is kept for the visit, so the other pages
open straight on it. Each tool has a "← Menu" link back.

## Shelf labels (`sels.html`)

Make and print SELs on an A4 sheet of 24 labels (3 across, 8 down, 70 × 37.125 mm, no margins), in the store's
label layout: name top left, big price bottom right, a QR code or barcode bottom left with the product code beside it.

- Type a name, price and how many; Enter moves to the next label. Prices are tidied ("4.5" → £4.50, "0.85" → 85p).
- Each product is saved to Floorlight (`sel_products`, via `sel_product_save`) when you leave its row and gets a
  product code (900001, 900002, ... per store). The QR code holds the product's number: leave Barcode no. blank for an
  in-store EAN-13 number made from the code (`200000` + code + check digit), or type the number from the product's own
  EAN-13 / EAN-8 / UPC-A barcode (the check digit is checked).
  Typing the name of a saved product brings back its price, barcode and code.
- Names and prices shrink to fit the label; a note shows if one still won't fit.
- "Where on the sheet to start" skips labels already used on a part-used sheet.
- Print at A4, scale 100% / Actual size, margins None, headers and footers off.
- Fonts: Archivo Black (price) and Arimo (name), both under the SIL Open Font License (`vendor/fonts/`).
- QR codes are drawn as SVG by `js/barcode.js` with qrcode-generator 1.4.4 (MIT, `vendor/qrcode/`), 11 mm square, medium error correction.

- **Code on the label**: a barcode or a QR code, remembered for each kind of label on that device.
- **Promotion labels** (switch at the top) are for the white and yellow sheets, same 24-label grid, each label 35 mm white
  and 35 mm yellow: name, crossed-out was price, barcode number, product code, barcode and a small number on the white; promotion
  price and "Offer ends dd.mm.yyyy" on the yellow. The yellow only shows in the preview (`.preview .sheet.promo-paper`); the print has
  just the words. They keep their own list and start position. Product code can be typed over for the shop's own; that's kept
  on the device only. The product's saved price is the was price, never the promotion price.

## Reports (`reports.html`)

The cleaning log and temperature checks from the Floorlight app, for a fortnight (Monday to Sunday, a new one every
two weeks), a month or chosen dates. Nothing to upload: the page reads them straight from Floorlight
(`cleaning_report`, `temp_report`). "Print or save as PDF" opens the browser's print box; choose A4, or Save as PDF
to keep a copy for inspections. Each printed report ends with a line to sign and date.

## Bus stop posters (`posters.html`)

A4 portrait price posters like the store's own, with the grey-blue border (can be turned off per poster): "ONLY" and the price in the yellow box at the top, the product
(and optional details) underneath, the offer end date and small print along the bottom. Several posters can be made at
once, each with a number of copies; each prints on its own A4 sheet. There's a live preview (tap for full size) and
thumbnails of every poster; text that's too long shrinks to fit, and the page warns if it still doesn't. Posters are
kept on that device only (localStorage). Fonts: Archivo Black and Arimo (OFL), in `vendor/fonts`.
