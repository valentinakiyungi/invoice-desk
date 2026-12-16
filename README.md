<div align="center">

<img src="docs/logo.svg" width="84" height="84" alt="Invoice Desk logo">

# Invoice Desk

**Turn invoices into clean, checked data, in seconds.**

Upload or paste an invoice. Invoice Desk pulls out the vendor, number, date, line items and total, checks that the numbers add up, and lets you correct anything before you save it.

[![Open the app](https://img.shields.io/badge/Open%20the%20app-valentinakiyungi.github.io%2Finvoice--desk-047857?style=for-the-badge)](https://valentinakiyungi.github.io/invoice-desk/)

[![Deploy to GitHub Pages](https://github.com/valentinakiyungi/invoice-desk/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/valentinakiyungi/invoice-desk/actions/workflows/deploy-pages.yml)
![Next.js](https://img.shields.io/badge/Next.js-TypeScript-000000?logo=nextdotjs&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

<br>

<img src="docs/screenshot-review.png" alt="Reviewing an invoice: the tally shows the total is off by $2.50" width="900">

</div>

---

## Contents

- [Highlights](#highlights)
- [Try it](#try-it)
- [How it works](#how-it-works)
- [Two ways to run it](#two-ways-to-run-it)
- [Run locally](#run-locally)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Deployment](#deployment)
- [Project structure](#project-structure)
- [Testing](#testing)
- [Limitations](#limitations)
- [Roadmap](#roadmap)
- [License](#license)

## Highlights

| | |
|---|---|
| **Reads real invoices** | Bullet lists, aligned tables, `3 x Item @ 45.00`, dotted leaders, European numbers (`2.400,00`), currency symbols and codes (USD, EUR, GBP, UGX, KES and more), and many date formats. |
| **Checks the math** | Line items must add up to the document's total. Quantities must be positive. Tax lines are recognised. Anything that doesn't add up is flagged with the exact difference. |
| **Human review** | The original document sits next to editable fields. Fields that couldn't be read are marked **Check**, and a live tally adds up every line as you type, ending in **=** or **≠**. |
| **Private by default** | The published app runs entirely in your browser: invoices are read and saved on your device and never uploaded. |
| **AI when you want it** | Connect the optional backend with a Google Gemini key to read photos, scans and unusual layouts. If Gemini is busy or out of quota, the built-in parser takes over. |
| **Saved and exportable** | Every invoice is saved as **Accepted** or **Needs review**. Filter and search the list, see totals per currency, undo a delete, and export to CSV with one row per line item. |

<div align="center">
<img src="docs/screenshot-saved.png" alt="Saved invoices with Accepted and Needs review status and CSV export" width="900">
</div>

## Try it

1. Open **[valentinakiyungi.github.io/invoice-desk](https://valentinakiyungi.github.io/invoice-desk/)**.
2. Click **Try a sample invoice**.
3. The sample's total is deliberately $2.50 higher than its line items, so the tally at the bottom shows **≠ Off by $2.50**. Fix the total (one click) or save it for review.
4. Add your own invoice: drop a PDF or text file, or paste the text anywhere on the page.

## How it works

```mermaid
flowchart LR
    A[Upload a file<br/>or paste text] --> B[Review screen]
    B --> C{Backend<br/>connected?}
    C -->|No: GitHub Pages| D[Built-in parser<br/>in the browser]
    C -->|Yes| E[FastAPI backend]
    E --> F[Gemini<br/>schema-bound JSON]
    E -.->|no key, quota used up<br/>or models failing| G[Built-in parser<br/>on the server]
    D --> H{Totals check}
    F --> H
    G --> H
    H --> B
    B -->|Save| I[(Browser storage<br/>or SQLite)]
    I --> J[Saved list<br/>and CSV export]
```

1. **Extract.** The document is read either by the built-in parser or, with the backend, by Gemini against a strict schema.
2. **Validate.** The result is checked: required fields, positive quantities, and `sum(qty × unit) = total` within 0.01.
3. **Review.** You correct anything uncertain. The totals check updates live.
4. **Save.** Invoices whose totals match are saved as **Accepted**, the rest as **Needs review**.

## Two ways to run it

| | **Browser only** (GitHub Pages) | **With the backend** (Render or your computer) |
|---|:---:|:---:|
| Pasted text and `.txt` files | ✅ | ✅ |
| PDFs that contain text | ✅ | ✅ |
| Photos, screenshots and scanned PDFs | — | ✅ with a Gemini key |
| AI extraction for unusual layouts | — | ✅ with a Gemini key |
| Where invoices are saved | This browser | SQLite database on the server |
| Anything uploaded? | No | To your server, and to Google if Gemini is on |
| Cost | Free | Free tiers available |

The web app decides at build time: if `NEXT_PUBLIC_API_URL` is empty it runs in the browser; if it holds a backend address it uses that backend.

## Run locally

**Requirements:** Node.js 20+ and, for the backend, Python 3.11+. A free Gemini API key from [Google AI Studio](https://aistudio.google.com) is optional.

**Web app only (no backend)**

```bash
git clone https://github.com/valentinakiyungi/invoice-desk.git
cd invoice-desk/frontend
npm install
echo 'NEXT_PUBLIC_API_URL=' > .env.local
npm run dev
```

Open http://localhost:3000.

**With the backend**

```bash
cd invoice-desk/backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env               # optional: add your GEMINI_API_KEY
python -m uvicorn main:app --reload
```

The API runs at http://127.0.0.1:8000, with interactive docs at `/docs`. In a second terminal, start the web app without the `.env.local` line above (or delete that file) and it connects to the local backend.

## Configuration

**Backend** (`backend/.env` locally, environment settings on Render)

| Variable | Purpose | Default |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API key. Optional: without it the built-in parser is used | none |
| `EXTRACTOR` | `auto` (Gemini, then parser), `gemini` (Gemini only) or `rules` (parser only, nothing sent to Google) | `auto` |
| `GEMINI_MODEL` | Primary model | `gemini-3.8-flash` |
| `GEMINI_FALLBACKS` | Comma-separated backup models | `gemini-3.5-flash,gemini-3.1-flash-lite` |
| `ALLOWED_ORIGINS` | Comma-separated web addresses allowed to call the API, e.g. `https://valentinakiyungi.github.io` | `http://localhost:3000,http://127.0.0.1:3000` |
| `EXTRACT_PER_HOUR` | Extractions allowed per IP per hour | `10` |
| `DB_PATH` | SQLite file location. Point it at a persistent disk in production | `backend/invoices.db` |
| `DATE_ORDER` | How the parser reads ambiguous dates like `03/04/2026`: `dmy` or `mdy` | `dmy` |

**Web app** (`frontend/.env.local` locally, repository variables on GitHub)

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | Backend address, with no trailing slash. **Unset:** the local backend at `http://127.0.0.1:8000`. **Empty** (or `browser`): no backend, everything runs in the browser |
| `NEXT_PUBLIC_BASE_PATH` | Sub-path the site is served from, e.g. `/invoice-desk` on GitHub Pages. Set automatically by the deploy workflow |
| `NEXT_PUBLIC_DATE_ORDER` | How the in-browser parser reads `03/04/2026`: `dmy` (default) or `mdy` |

Never commit `.env` files. Model names change over time, so update `GEMINI_MODEL` if Google retires one.

## API reference

All `/invoices` and `/extract` requests need an `X-Client-Id` header (8 to 64 letters, digits or dashes). The web app generates one per browser and uses it to keep each visitor's data separate.

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Liveness check, plus whether Gemini is configured and the extractor mode |
| `POST` | `/validate` | Validate an invoice JSON body and run the totals check |
| `POST` | `/extract` | Extract fields from an uploaded file (`file`) or pasted text (`text`). The response includes `engine` (`gemini` or `parser`) and a `notice` |
| `GET` | `/invoices` | List the visitor's saved invoices |
| `POST` | `/invoices` | Save an invoice. Status is set automatically |
| `DELETE` | `/invoices/{id}` | Delete a saved invoice |
| `GET` | `/invoices/export.csv` | Download saved invoices as CSV, one row per line item |

Limits: 8 MB per file, 50,000 characters of pasted text, 10 extractions per hour per IP.

**Invoice schema**

| Field | Type | Rules |
|---|---|---|
| `vendor`, `invoice_no`, `date` | string | required |
| `lines[].desc` | string | required |
| `lines[].qty` | number | greater than 0 |
| `lines[].unit` | number | 0 or greater |
| `total` | number | required |
| `currency` | string | defaults to `USD` |

**Example**

```bash
curl -X POST http://127.0.0.1:8000/extract \
  -H "X-Client-Id: demo-client-1234" \
  -F "file=@sample-invoice.txt"
```

```json
{
  "vendor": "ACME Supplies Ltd",
  "invoice_no": "A-1042",
  "date": "2026-09-28",
  "currency": "USD",
  "lines": [
    {"desc": "Toner cartridge", "qty": 3, "unit": 45.0},
    {"desc": "Delivery", "qty": 1, "unit": 12.5}
  ],
  "total": 150.0,
  "uncertain": [],
  "engine": "parser",
  "notice": "Read by the built-in parser (Gemini is not configured)."
}
```

The lines add up to 147.50 but the document says 150.00, so `POST /validate` returns `{"valid": true, "totals_match": false}` and the app shows **Needs review**.

## Deployment

### Web app on GitHub Pages

The workflow in `.github/workflows/deploy-pages.yml` builds the web app as a static site and publishes it on every push to `main`.

1. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Push to `main`, or run **Deploy to GitHub Pages** from the **Actions** tab.
3. The site is published at `https://<your-username>.github.io/invoice-desk/`.

To connect the published site to a hosted backend, add a repository variable **`API_URL`** with the backend address (Settings → Secrets and variables → Actions → Variables), add your Pages address to the backend's `ALLOWED_ORIGINS`, and re-run the workflow.

### Backend on Render (optional)

The repository includes a `render.yaml` Blueprint. On Render choose **New → Blueprint**, pick this repository, and fill in `ALLOWED_ORIGINS` (for example `https://valentinakiyungi.github.io`) and, optionally, `GEMINI_API_KEY`.

To set it up by hand instead: root directory `backend`, build command `pip install -r requirements.txt`, start command `uvicorn main:app --host 0.0.0.0 --port $PORT`, health check path `/health`.

## Project structure

```
invoice-desk/
├── .github/workflows/
│   └── deploy-pages.yml   # builds and publishes the web app to GitHub Pages
├── backend/               # FastAPI service (optional)
│   ├── main.py            # API routes, limits, CORS
│   ├── extractor.py       # Gemini extraction with retries and model fallback
│   ├── rules.py           # built-in parser used when Gemini is unavailable
│   ├── schemas.py         # Pydantic invoice model and totals rule
│   ├── db.py              # SQLite storage, separated per visitor
│   └── test_api.py        # tests
├── frontend/              # Next.js web app (static export)
│   └── src/
│       ├── app/           # page, layout, icons
│       └── lib/
│           ├── api.ts     # talks to the backend, or to the browser engine
│           ├── browser.ts # in-browser extraction, PDF text and storage
│           └── parser.ts  # built-in parser (TypeScript)
├── docs/                  # logo and screenshots for this README
├── render.yaml            # Render Blueprint for the backend
└── sample-invoice.txt
```

## Testing

```bash
cd backend
python -m pytest -v
```

16 tests cover validation, per-visitor separation, CSV export, the built-in parser (including European tables and tax lines), PDF and text uploads, rate limiting, and falling back from Gemini to the parser.

## Limitations

- **Browser-only mode keeps data per browser.** On GitHub Pages, invoices are stored in that browser only. Export to CSV to keep a copy or move to another device.
- **Photos and scans need Gemini.** Without the backend and a Gemini key, only text and PDFs with a text layer can be read.
- **The built-in parser is simpler than an AI model.** It handles typical layouts well but can miss fields on unusual ones. Missing fields are highlighted for review.
- **Free hosting is temporary.** On Render's free plan the SQLite file can be lost on restart, and the first request after a quiet period can take up to a minute. Use a persistent disk and `DB_PATH` for permanent storage.
- **Privacy with Gemini.** With a Gemini key, documents are sent to Google. The free tier may use submitted content to improve Google's products, so use sample data only, or set `EXTRACTOR=rules`.

## Roadmap

- [x] FastAPI service, Pydantic schema, totals validation
- [x] Gemini extraction from images, PDFs and text, with retries and model fallback
- [x] Built-in parser fallback when Gemini is unavailable
- [x] Review screen with side-by-side document view and uncertain-field highlighting
- [x] Saved invoices, per-visitor separation, CSV export
- [x] Static deployment on GitHub Pages with in-browser parsing and storage
- [x] Automated tests (16)
- [ ] Edit saved invoices
- [ ] Persistent database (hosted Postgres)
- [ ] Evaluation set with ground-truth labels and field-level accuracy
- [ ] In-browser OCR for photos without the backend
- [ ] User accounts

## License

Released under the [MIT License](LICENSE).
