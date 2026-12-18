# Receipt to Google Sheets

A complete web application that lets non-technical users upload receipt images or PDFs, automatically extract **Name**, **Price (ex-VAT)**, **VAT Amount**, and **Total Amount** using OCR, and save the data into a Google Sheet.

## Features

- Upload JPG / JPEG / PNG / WEBP / PDF receipts
- Client-side OCR with Tesseract.js (no paid AI keys)
- PDF text extraction + image fallback
- Heuristic parsing that looks for VAT / Total labels and validates Price + VAT ≈ Total
- Editable extracted fields with auto-recalculated Total
- Google Sheet ID + tab name saved permanently in the browser (localStorage)
- Edit Settings anytime
- Append new rows or update existing rows in Google Sheets
- Saved receipts history with Edit capability
- Service-account based Google Sheets access (end user never needs Google OAuth)
- Responsive UI (mobile / tablet / desktop)
- Vercel-ready

## One-time owner setup (you)

### 1. Create a Google Cloud service account

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a project (or select one)
3. Enable **Google Sheets API**
4. Create a **Service Account**
5. Create a JSON key and download it
6. Note the `client_email` and `private_key`

### 2. Environment variables

Set these on Vercel (or in `.env.local` for local development):

```
GOOGLE_CLIENT_EMAIL=your-service-account@....iam.gserviceaccount.com
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nMIIE...\n-----END PRIVATE KEY-----\n"
```

> Important: keep the `\n` characters (or paste the key with real newlines). Never expose these in frontend code.

### 3. Deploy to Vercel

```bash
# From project root
npm install
# Optional local test
npm run dev

# Deploy
npx vercel
# or connect the GitHub repo in the Vercel dashboard
```

In the Vercel project → Settings → Environment Variables, add the two variables above for Production (and Preview if you want).

### 4. Share Google Sheets with the service account

For every Google Sheet that users will write to:

1. Open the spreadsheet
2. Click **Share**
3. Add the service account email (`GOOGLE_CLIENT_EMAIL`) as **Editor**
4. Uncheck “Notify people”

Users only need the **Sheet ID** (from the URL) and the **tab name**.

## End-user flow (no technical knowledge required)

1. Open the shared website link
2. Enter Google Sheet ID and tab name (e.g. `Sheet1`) once → **Save Settings**
3. Upload a receipt
4. Click **Read Receipt**
5. Review / edit the extracted Name, Price, VAT, Total
6. Click **Save to Google Sheets**
7. Later: use **Edit** on any history item to update the existing row (does not create a duplicate)

Settings stay in the browser until the user clears site data or clicks Edit Settings.

## Sheet columns

The app writes exactly these four columns (header is created automatically if missing):

| Name | Price | VAT Amount | Total Amount |

## Local development

```bash
cp .env.example .env.local
# Fill in GOOGLE_CLIENT_EMAIL and GOOGLE_PRIVATE_KEY

npm install
npm run dev
```

Open http://localhost:3000

## Tech stack

- Next.js (App Router) + React + TypeScript
- Tailwind CSS
- Tesseract.js (OCR)
- pdfjs-dist (PDF text + render)
- googleapis (Sheets API via service account)

## Security notes

- Service account private key lives only in server environment variables
- Sheet ID / tab name validation on the API
- Numeric sanitization
- No receipt images are stored on the server
- History is kept in the user’s browser (localStorage)

## Troubleshooting

| Issue | Fix |
|-------|-----|
| “Permission denied” | Share the sheet with the service account email as Editor |
| “Credentials not configured” | Set `GOOGLE_CLIENT_EMAIL` and `GOOGLE_PRIVATE_KEY` on the host |
| OCR finds wrong amounts | Edit the fields manually before saving; Total auto-recalculates |
| PDF yields little text | App falls back to rendering the first page and running OCR |

## License

MIT – use freely.
