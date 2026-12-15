# Invoice Desk

![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-TypeScript-000000?logo=nextdotjs&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)

**Live app:** [valentinakiyungi.github.io/invoice-desk](https://valentinakiyungi.github.io/invoice-desk/)


Invoice Desk turns invoice documents into validated, structured data. Upload a PDF, photo, or text: Google Gemini extracts the fields against a strict schema (or a built-in parser does, when Gemini isn't available), automated checks catch inconsistencies, and a reviewer corrects anything uncertain before the invoice is saved.

## Table of contents

- [Features](#features)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Run locally](#run-locally)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Demonstrations](#demonstrations)
- [Deployment](#deployment)
- [Limitations](#limitations)
- [Roadmap](#roadmap)
- [License](#license)

## Features

- **Multi-format extraction:** PDFs, images (photos, screenshots, scans), and plain text, read directly by Gemini.
- **Works without Gemini:** a built-in parser reads pasted text, `.txt` files and PDFs with a text layer. It runs when no API key is set, when the quota runs out, or when every model fails, so the app never stops working.
- **Schema-bound output:** the model fills a fixed schema, and a stricter Pydantic model re-validates the result.
- **Automatic checks:** line items must sum to the document total, quantities must be positive, and every mismatch is flagged for review.
- **Review interface:** the original document sits next to editable fields, and fields the model was unsure about are highlighted.
- **Resilient model calls:** retries with backoff when the model is busy, falls back to other models, then to the built-in parser.
- **Runs on GitHub Pages with no server:** the published site reads invoices in the visitor's browser (text, text files and PDFs) and saves them on their device. Nothing is uploaded.
- **Clear status:** the app shows whether Gemini or the built-in parser is active, which engine read each invoice, and a "server waking up" message with a retry button when the backend is asleep.
- **Saved invoices:** stored per visitor, with status (Accepted or Needs review), delete, and CSV export.
- **Abuse protection:** upload size limits, an hourly extraction limit per IP, and per-visitor data separation.

## How it works

```mermaid
flowchart LR
    A[Upload file or paste text] --> B[Next.js review UI]
    B -->|POST /extract| C[FastAPI]
    C --> D[Gemini<br/>schema-bound JSON<br/>retries and fallbacks]
    C -.->|no key, quota used up,<br/>or models failing| P[Built-in parser<br/>text and PDF text]
    D --> E{Pydantic validation<br/>and totals check}
    P --> E
    E --> B
    B -->|POST /invoices| F[(SQLite)]
    F --> G[Saved list and CSV export]
```

1. The browser sends the file to `/extract` along with an anonymous visitor ID.
2. The backend sends the document and a strict prompt to Gemini and requests JSON matching a schema. If Gemini isn't configured or fails, the built-in parser reads the text instead and lists anything it could not find as uncertain.
3. The response is validated again by the stricter `Invoice` model. Unparseable answers are retried.
4. The UI shows the extracted fields next to the original. The reviewer corrects them, and the totals check updates live.
5. Saving stores the invoice with its status. Invoices whose totals do not match are saved as "Needs review".

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Python, FastAPI, Pydantic, SQLite |
| LLM | Google Gemini via the `google-genai` SDK (optional) |
| Fallback parser | Regular expressions and heuristics in `backend/rules.py`, PDF text via `pypdf` |
| Frontend | Next.js, React, TypeScript, Tailwind CSS |
| Tests | pytest, FastAPI TestClient |
| Hosting | GitHub Pages or Vercel (frontend), Render (backend, optional) |

## Run locally

**Requirements:** Python 3.11+ and Node.js 20+. A free Gemini API key from [Google AI Studio](https://aistudio.google.com) is optional: it adds photos, scans and messy layouts. Without one, the built-in parser handles text and PDFs.

**Backend**

```bash
git clone https://github.com/valentinakiyungi/invoice-desk.git
cd invoice-desk/backend

python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt

cp .env.example .env               # optional: add your GEMINI_API_KEY

python -m pytest -v                # run the tests
python -m uvicorn main:app --reload
```

The API runs at http://127.0.0.1:8000, with interactive docs at `/docs`.

**Frontend** (in a second terminal)

```bash
cd invoice-desk/frontend
npm install
echo "NEXT_PUBLIC_API_URL=http://127.0.0.1:8000" > .env.local
npm run dev
```

Open http://localhost:3000.

## Configuration

**Backend** (`backend/.env` locally, environment settings on Render)

| Variable | Purpose | Default |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API key. Optional: without it the built-in parser is used | none |
| `EXTRACTOR` | `auto` (Gemini, then parser), `gemini` (Gemini only) or `rules` (parser only, nothing sent to Google) | `auto` |
| `GEMINI_MODEL` | Primary model | `gemini-3.8-flash` |
| `GEMINI_FALLBACKS` | Comma-separated backup models | `gemini-3.5-flash,gemini-3.1-flash-lite` |
| `ALLOWED_ORIGINS` | Comma-separated allowed frontend origins | `http://localhost:3000,http://127.0.0.1:3000` |
| `EXTRACT_PER_HOUR` | Extractions allowed per IP per hour | `10` |
| `DB_PATH` | SQLite file location. Point it at a persistent disk in production | `backend/invoices.db` |
| `DATE_ORDER` | How the parser reads ambiguous dates like `03/04/2026`: `dmy` or `mdy` | `dmy` |

**Frontend**

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | Backend base URL, with no trailing slash. Leave it **unset** for the local backend at `http://127.0.0.1:8000`; set it to an **empty value** (or `browser`) to run everything in the browser with no backend |
| `NEXT_PUBLIC_BASE_PATH` | Sub-path the site is served from, e.g. `/invoice-desk` on GitHub Pages. Leave unset elsewhere |
| `NEXT_PUBLIC_DATE_ORDER` | How the in-browser parser reads `03/04/2026`: `dmy` (default) or `mdy` |

Never commit `.env` files. Model names change over time, so update `GEMINI_MODEL` if Google retires one.

## API reference

All `/invoices` and `/extract` requests require an `X-Client-Id` header (8 to 64 letters, digits, or dashes). The web app generates one per browser and uses it to keep each visitor's data separate.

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

### Invoice schema

| Field | Type | Rules |
|---|---|---|
| `vendor`, `invoice_no`, `date` | string | required |
| `lines[].desc` | string | required |
| `lines[].qty` | number | greater than 0 |
| `lines[].unit` | number | 0 or greater |
| `total` | number | required |
| `currency` | string | defaults to `USD` |

**Business rule:** `sum(qty * unit)` must equal `total` within 0.01.

## Demonstrations

### 1. Extract an invoice

```bash
curl -X POST http://127.0.0.1:8000/extract \
  -H "X-Client-Id: demo-client-1234" \
  -F "file=@sample-invoice.txt"
```

Example response (the values depend on the model):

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
  "engine": "gemini",
  "notice": ""
}
```

### 2. Catch a total that does not add up

The lines above sum to 147.50, but the document says 150.00:

```bash
curl -X POST http://127.0.0.1:8000/validate \
  -H "Content-Type: application/json" \
  -d '{"vendor":"ACME","invoice_no":"A-1","date":"2026-09-28",
       "lines":[{"desc":"Toner","qty":3,"unit":45},{"desc":"Delivery","qty":1,"unit":12.5}],
       "total":150,"currency":"USD"}'
```

```json
{"valid": true, "totals_match": false}
```

In the web app this shows as an amber "Needs review" banner stating how far off the total is.

### 3. Malformed input is rejected

A line with `"qty": 0` returns HTTP 422 with a message naming the field, before any business logic runs.

## Deployment

### GitHub Pages (no server needed)

The workflow in `.github/workflows/deploy-pages.yml` builds the web app as a static site and publishes it on every push to `main`.

1. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
2. Push to `main`, or run the workflow from the **Actions** tab.
3. The site appears at `https://<your-username>.github.io/invoice-desk/`.

By default the published site runs entirely in the browser: the built-in parser reads pasted text, text files and PDFs with a text layer, and saved invoices stay in that browser. To connect it to a hosted backend instead (for Gemini, photos and scans), add a repository variable **`API_URL`** (Settings → Secrets and variables → Actions → Variables) with the backend address, add `https://<your-username>.github.io` to the backend's `ALLOWED_ORIGINS`, and re-run the workflow.

### Render and Vercel

- **Backend (Render):** the repository includes a `render.yaml` Blueprint. On Render choose **New → Blueprint**, pick this repository, and fill in `ALLOWED_ORIGINS` (your Vercel address) and, optionally, `GEMINI_API_KEY`. To set it up by hand instead: root directory `backend`, build command `pip install -r requirements.txt`, start command `uvicorn main:app --host 0.0.0.0 --port $PORT`, health check path `/health`.
- **Frontend (Vercel):** root directory `frontend`. Set `NEXT_PUBLIC_API_URL` to the Render address and redeploy, because the value is applied at build time.
- The backend also allows origins matching `invoice-desk*.vercel.app` so preview deployments work.

## Limitations

- **Storage is temporary on free hosting.** SQLite lives on the server's disk, so saved invoices can disappear when the server restarts. On a paid Render plan, attach a persistent disk and set `DB_PATH` to a file on it (for example `/var/data/invoices.db`).
- **Cold starts.** The free backend sleeps when idle, so the first request can take up to a minute.
- **Shared quota.** All users share one free Gemini quota. When it runs out, text and PDF invoices are read by the built-in parser; photos and scans show a clear message.
- **The built-in parser is simpler than Gemini.** It is good at typical layouts (bullet lists, aligned tables, `3 x Item @ 45.00`, European number formats) but can miss fields on unusual ones. Missing fields are highlighted for review.
- **No accounts.** Visitors are identified by an anonymous ID stored in their browser. Clearing browser data loses access to saved invoices.
- **In-browser mode keeps data per browser.** On GitHub Pages without a backend, invoices are stored in that browser only. Export to CSV to keep a copy.
- **Privacy.** With a Gemini key, documents are sent to Google Gemini. The free tier may use submitted content to improve Google's products, so use sample data only, or set `EXTRACTOR=rules` to keep everything on your server.

## Roadmap

- [x] FastAPI service, Pydantic schema, totals validation
- [x] Gemini extraction from images, PDFs, and text, with retries and model fallback
- [x] Review UI with side-by-side document view and uncertain-field highlighting
- [x] SQLite storage, per-visitor separation, CSV export
- [x] Built-in parser fallback when Gemini is unavailable
- [x] Static deployment on GitHub Pages with in-browser parsing and storage
- [x] Automated tests (16)
- [x] Deployed on Vercel and Render
- [ ] Persistent database (hosted Postgres)
- [ ] Evaluation set with ground-truth labels and field-level accuracy reporting
- [ ] Tracing: latency, model used, retries, and cost per extraction
- [ ] Retrieval over past vendors to normalize names
- [ ] User accounts

## License

This project is licensed under the [MIT License](LICENSE).

