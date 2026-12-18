import type { ReceiptData } from "./types";

function todayFormatted(): string {
  const d = new Date();
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${d.getDate()}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

function formatDateFromParts(day: number, monthIdx: number, year: number): string {
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  if (year < 100) year += 2000;
  return `${day}-${months[monthIdx]}-${year}`;
}

function parseMoneyToken(raw: string): number | null {
  const cleaned = raw.replace(/[£$€,\s]/g, "").replace(/,/g, "");
  const value = parseFloat(cleaned);
  if (isNaN(value) || value <= 0 || value >= 1_000_000) return null;
  return Math.round(value * 100) / 100;
}

/**
 * Parse OCR / PDF text → Date, Product, Price (ex-VAT), VAT.
 * Tuned for UK receipts (fuel, retail) with Ex.VAT / VAT / Inc.VAT tables.
 */
export function parseReceiptText(text: string): ReceiptData {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[ ]+/g, " ");

  const lines = normalized
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const lowerLines = lines.map((l) => l.toLowerCase());
  const fullLower = lowerLines.join(" \n ");

  // ── Date ──────────────────────────────────────────────
  let date = "";

  // e.g. Thu 17 Dec 2026 15:59:03
  const longDate =
    /\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\s+(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{2,4})\b/i;
  // e.g. 17 Dec 2026
  const medDate =
    /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{2,4})\b/i;
  // e.g. 17/12/26 or 17-12-2026
  const slashDate = /\b(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})\b/;

  const monthMap: Record<string, number> = {
    jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
    jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  };

  for (const line of lines) {
    let m = line.match(longDate) || line.match(medDate);
    if (m) {
      const day = parseInt(m[1], 10);
      const mon = monthMap[m[2].slice(0, 3).toLowerCase()];
      const year = parseInt(m[3], 10);
      if (mon !== undefined) {
        date = formatDateFromParts(day, mon, year);
        break;
      }
    }
    m = line.match(slashDate);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      const year = parseInt(m[3], 10);
      // UK style DD/MM/YY
      if (a <= 31 && b <= 12) {
        date = formatDateFromParts(a, b - 1, year);
        break;
      }
    }
  }
  if (!date) date = todayFormatted();

  // ── Product (prefer fuel / line-item names) ───────────
  const fuelWords = [
    "diesel", "petrol", "unleaded", "super unleaded", "premium diesel",
    "gas oil", "adblue", "lpg",
  ];
  let product = "";

  for (const line of lines) {
    const lower = line.toLowerCase();
    for (const fuel of fuelWords) {
      if (lower.includes(fuel)) {
        // Prefer clean product name, not the whole pump line
        const idx = lower.indexOf(fuel);
        const snippet = line.slice(idx, idx + fuel.length);
        product = snippet.charAt(0).toUpperCase() + snippet.slice(1).toLowerCase();
        // If line is like "Diesel Pump5..." keep just Diesel
        break;
      }
    }
    if (product) break;
  }

  // Merchant + product fallback
  if (!product) {
    const skip = [
      "receipt", "invoice", "bill", "tax", "vat", "total", "subtotal",
      "date", "time", "tel", "phone", "address", "thank", "welcome",
      "cashier", "order", "qty", "quantity", "price", "amount",
      "customer", "copy", "approved", "chip", "pin", "retain",
      "american express", "visa", "mastercard", "sale", "store",
      "limited", "road", "street", "higham", "please",
    ];
    for (const line of lines) {
      const lower = line.toLowerCase();
      const isMostlyNumber = /^[\d\s.,£$€%:@\/\-]+$/i.test(line);
      const hasSkip = skip.some((w) => lower.includes(w));
      if (
        !isMostlyNumber &&
        !hasSkip &&
        line.length >= 3 &&
        line.length <= 60 &&
        /[a-zA-Z]{3,}/.test(line)
      ) {
        product = line;
        break;
      }
    }
  }
  if (!product) product = "Unknown Item";

  // ── Money: Ex.VAT / VAT / Inc.VAT table (UK style) ────
  // Pattern on one line: 20%  102.06  20.41  122.47
  // or header line Ex.VAT VAT Inc.VAT then numbers on next line
  let price: number | null = null;
  let vat: number | null = null;
  let total: number | null = null;

  // 1) Explicit labeled Ex.VAT / excl
  for (let i = 0; i < lines.length; i++) {
    const lower = lowerLines[i];
    const nums = [...lines[i].matchAll(/£?\s*([0-9]+(?:\.[0-9]{1,2})?)/g)]
      .map((m) => parseMoneyToken(m[1]))
      .filter((v): v is number => v !== null);

    if (/(ex\.?\s*vat|excl\.?\s*vat|excluding vat|net amount)/i.test(lower)) {
      // Prefer numbers on same line that are not the rate (20)
      const candidates = nums.filter((n) => n > 1 && n !== 20);
      if (candidates.length) price = candidates[0];
    }
    if (/(inc\.?\s*vat|including vat|grand total|amount due)/i.test(lower)) {
      const candidates = nums.filter((n) => n > 1 && n !== 20);
      if (candidates.length) total = candidates[candidates.length - 1];
    }
  }

  // 2) VAT breakdown row: rate%  ex  vat  inc
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lower = lowerLines[i];
    // Skip pure header lines
    if (/vat\s*rate/i.test(lower) && /ex\.?\s*vat/i.test(lower)) continue;

    // e.g. 20% 102.06 20.41 122.47
    const row =
      line.match(
        /(\d{1,2})\s*%\s+£?\s*([0-9]+(?:\.[0-9]{1,2})?)\s+£?\s*([0-9]+(?:\.[0-9]{1,2})?)\s+£?\s*([0-9]+(?:\.[0-9]{1,2})?)/
      ) ||
      line.match(
        /(\d{1,2})\s*%\s+([0-9]+(?:\.[0-9]{1,2})?)\s+([0-9]+(?:\.[0-9]{1,2})?)\s+([0-9]+(?:\.[0-9]{1,2})?)/
      );

    if (row) {
      const rate = parseInt(row[1], 10);
      const ex = parseMoneyToken(row[2]);
      const v = parseMoneyToken(row[3]);
      const inc = parseMoneyToken(row[4]);
      if (rate >= 5 && rate <= 25 && ex && v && inc) {
        // Validate: ex + vat ≈ inc
        const sum = Math.round((ex + v) * 100) / 100;
        if (Math.abs(sum - inc) <= 0.05) {
          price = ex;
          vat = v;
          total = inc;
          break;
        }
      }
    }
  }

  // 3) Numbers under a header row "Ex.VAT  VAT  Inc.VAT"
  for (let i = 0; i < lines.length - 1; i++) {
    const header = lowerLines[i];
    if (/ex\.?\s*vat/.test(header) && /\bvat\b/.test(header) && /inc/.test(header)) {
      const next = lines[i + 1];
      const nums = [...next.matchAll(/([0-9]+(?:\.[0-9]{1,2})?)/g)]
        .map((m) => parseMoneyToken(m[1]))
        .filter((v): v is number => v !== null && v > 1);
      // May start with rate 20
      let vals = nums;
      if (vals[0] === 20 || vals[0] === 5) vals = vals.slice(1);
      if (vals.length >= 3) {
        const [ex, v, inc] = vals;
        const sum = Math.round((ex + v) * 100) / 100;
        if (Math.abs(sum - inc) <= 0.05) {
          price = ex;
          vat = v;
          total = inc;
          break;
        }
      }
    }
  }

  // 4) Labeled Total £122.47
  if (total === null) {
    for (let i = 0; i < lines.length; i++) {
      const lower = lowerLines[i];
      if (/^total\b/.test(lower) || /\btotal\b/.test(lower)) {
        if (/sub\s*total|vat\s*total|item/.test(lower)) continue;
        const nums = [...lines[i].matchAll(/£\s*([0-9]+(?:\.[0-9]{1,2})?)/g)]
          .map((m) => parseMoneyToken(m[1]))
          .filter((v): v is number => v !== null);
        if (nums.length) {
          total = nums[nums.length - 1];
          break;
        }
        // number without £ on same line
        const plain = [...lines[i].matchAll(/\b([0-9]+\.[0-9]{2})\b/g)]
          .map((m) => parseMoneyToken(m[1]))
          .filter((v): v is number => v !== null && v > 1);
        if (plain.length) {
          total = plain[plain.length - 1];
          break;
        }
      }
    }
  }

  // 5) Standalone VAT amount (avoid rate 20%)
  if (vat === null) {
    for (let i = 0; i < lines.length; i++) {
      const lower = lowerLines[i];
      if (!/\bvat\b/.test(lower)) continue;
      if (/rate|%|inc\.?\s*vat|ex\.?\s*vat|number|reg/.test(lower) && !/\bvat\s*[£0-9]/.test(lower)) {
        // still allow "VAT 20.41" style
      }
      const nums = [...lines[i].matchAll(/([0-9]+(?:\.[0-9]{1,2})?)/g)]
        .map((m) => parseMoneyToken(m[1]))
        .filter((v): v is number => v !== null);
      // Drop obvious rate 20
      const filtered = nums.filter((n) => n !== 20 && n !== 5 && n < 500);
      if (filtered.length === 1 && filtered[0] < (total ?? 9999)) {
        vat = filtered[0];
        break;
      }
    }
  }

  // 6) Infer missing pieces
  if (price === null && total !== null && vat !== null) {
    price = Math.round((total - vat) * 100) / 100;
  }
  if (vat === null && price !== null && total !== null) {
    vat = Math.round((total - price) * 100) / 100;
  }
  if (price === null && total !== null && vat === null) {
    // Assume 20% VAT UK
    price = Math.round((total / 1.2) * 100) / 100;
    vat = Math.round((total - price) * 100) / 100;
  }

  // Fallback: largest £ amount as total, derive 20% VAT
  if (price === null) {
    const allPound = lines
      .flatMap((l) => [...l.matchAll(/£\s*([0-9]+(?:\.[0-9]{1,2})?)/g)])
      .map((m) => parseMoneyToken(m[1]))
      .filter((v): v is number => v !== null);
    if (allPound.length) {
      total = Math.max(...allPound);
      price = Math.round((total / 1.2) * 100) / 100;
      vat = Math.round((total - price) * 100) / 100;
    }
  }

  if (price === null) price = 0;
  if (vat === null) vat = 0;

  // Sanity: reject tiny OCR noise as product
  if (product.length <= 2 || /^[\d\s]+$/.test(product)) {
    product = "Unknown Item";
  }

  return {
    date,
    product: product.slice(0, 200),
    price: Math.round(price * 100) / 100,
    vat: Math.round(vat * 100) / 100,
  };
}
