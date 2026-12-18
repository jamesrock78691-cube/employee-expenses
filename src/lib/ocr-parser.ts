import type { ReceiptData } from "./types";

/**
 * Parse OCR / PDF text to extract Name, Price (ex-VAT), VAT Amount, Total.
 * Uses label heuristics and arithmetic validation.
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

  // Collect all money-like numbers with context
  const moneyRegex =
    /(?:^|[\s:])(?:Rs\.?|PKR|USD|EUR|GBP|\$|€|£)?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{1,2})?|[0-9]+(?:\.[0-9]{1,2})?)\s*(?:Rs\.?|PKR)?/gi;

  interface MoneyHit {
    value: number;
    line: string;
    lineIndex: number;
    raw: string;
  }

  const moneyHits: MoneyHit[] = [];
  lines.forEach((line, idx) => {
    let m: RegExpExecArray | null;
    const re = new RegExp(moneyRegex.source, "gi");
    while ((m = re.exec(line)) !== null) {
      const raw = m[1].replace(/,/g, "");
      const value = parseFloat(raw);
      if (!isNaN(value) && value > 0 && value < 1_000_000) {
        moneyHits.push({ value, line, lineIndex: idx, raw: m[0] });
      }
    }
  });

  // Label-based extraction
  const lowerLines = lines.map((l) => l.toLowerCase());

  function findByLabels(
    labels: string[],
    excludeLabels: string[] = []
  ): number | null {
    for (let i = 0; i < lowerLines.length; i++) {
      const line = lowerLines[i];
      const hasLabel = labels.some((lb) => line.includes(lb));
      const hasExclude = excludeLabels.some((ex) => line.includes(ex));
      if (hasLabel && !hasExclude) {
        // Prefer number on same line
        const sameLineHits = moneyHits.filter((h) => h.lineIndex === i);
        if (sameLineHits.length > 0) {
          // Take the rightmost / last number on the line (often the amount)
          return sameLineHits[sameLineHits.length - 1].value;
        }
        // Look at next 1-2 lines
        for (let j = 1; j <= 2; j++) {
          const nextHits = moneyHits.filter((h) => h.lineIndex === i + j);
          if (nextHits.length > 0) {
            return nextHits[nextHits.length - 1].value;
          }
        }
      }
    }
    return null;
  }

  // VAT / Tax amount
  const vat =
    findByLabels(
      [
        "vat amount",
        "vat amt",
        "vat",
        "tax amount",
        "tax amt",
        "gst",
        "sales tax",
        "sst",
        "service tax",
        "tax",
      ],
      ["total", "incl", "including", "subtotal", "sub total"]
    ) ?? 0;

  // Total
  let total =
    findByLabels(
      [
        "grand total",
        "total amount",
        "amount due",
        "net total",
        "total payable",
        "total due",
        "balance due",
        "amount payable",
        "total",
      ],
      ["subtotal", "sub total", "vat", "tax", "item"]
    ) ?? null;

  // Subtotal / Price excluding VAT
  let price =
    findByLabels(
      [
        "subtotal",
        "sub total",
        "sub-total",
        "net amount",
        "amount excl",
        "excl. vat",
        "excluding vat",
        "before tax",
        "taxable amount",
        "net",
      ],
      ["total", "grand"]
    ) ?? null;

  // Item / product name – take a meaningful line that is not pure number / label
  let name = "";
  const skipNameWords = [
    "receipt",
    "invoice",
    "bill",
    "tax",
    "vat",
    "total",
    "subtotal",
    "date",
    "time",
    "tel",
    "phone",
    "address",
    "thank",
    "welcome",
    "cashier",
    "order",
    "qty",
    "quantity",
    "price",
    "amount",
  ];

  for (const line of lines) {
    const lower = line.toLowerCase();
    const isMostlyNumber = /^[\d\s.,Rs$€£PKR]+$/i.test(line);
    const hasSkip = skipNameWords.some((w) => lower.includes(w));
    if (
      !isMostlyNumber &&
      !hasSkip &&
      line.length >= 3 &&
      line.length <= 80 &&
      /[a-zA-Z]/.test(line)
    ) {
      // Prefer lines that look like product names (have letters + maybe numbers)
      name = line;
      break;
    }
  }

  // Fallback name: first non-empty meaningful line or "Unknown Item"
  if (!name) {
    const candidate = lines.find(
      (l) =>
        l.length > 2 &&
        /[a-zA-Z]/.test(l) &&
        !/^[\d\s.,]+$/.test(l)
    );
    name = candidate || "Unknown Item";
  }

  // Arithmetic validation & inference
  // Prefer cases where price + vat ≈ total
  const allValues = [...new Set(moneyHits.map((h) => h.value))].sort(
    (a, b) => a - b
  );

  if (total === null && allValues.length > 0) {
    // Often the largest is total
    total = Math.max(...allValues);
  }

  if (price === null && total !== null && vat > 0) {
    // Infer price = total - vat
    const inferred = Math.round((total - vat) * 100) / 100;
    if (inferred > 0) price = inferred;
  }

  if (price === null && total !== null && vat === 0) {
    // No VAT found – treat total as price, vat 0
    price = total;
  }

  if (price === null && allValues.length >= 1) {
    // Fallback: second largest or first
    price =
      allValues.length >= 2
        ? allValues[allValues.length - 2]
        : allValues[0];
  }

  if (price === null) price = 0;
  if (total === null) total = Math.round((price + vat) * 100) / 100;

  // Final consistency: if price + vat is close to total, keep; else recalculate total
  const computed = Math.round((price + vat) * 100) / 100;
  const diff = Math.abs(computed - total);
  if (diff > 0.05 && diff / Math.max(total, 1) > 0.02) {
    // Significant difference – trust price + vat more, or keep labeled total if labels were strong
    // Prefer labeled total if present, else recompute
    total = computed;
  }

  // Round to 2 decimals
  price = Math.round(price * 100) / 100;
  const vatAmount = Math.round(vat * 100) / 100;
  const totalAmount = Math.round(total * 100) / 100;

  return {
    name: name.slice(0, 200),
    price,
    vatAmount,
    totalAmount,
  };
}
