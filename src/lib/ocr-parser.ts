import type { ReceiptData } from "./types";

function todayFormatted(): string {
  const d = new Date();
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${d.getDate()}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

/**
 * Parse OCR / PDF text to extract Date, Product, Price (ex-VAT), VAT.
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
        const sameLineHits = moneyHits.filter((h) => h.lineIndex === i);
        if (sameLineHits.length > 0) {
          return sameLineHits[sameLineHits.length - 1].value;
        }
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

  // Date extraction
  let date = "";
  const datePatterns = [
    /\b(\d{1,2}[-/\s](?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[-/\s]\d{2,4})\b/i,
    /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+\d{2,4})\b/i,
    /\b(\d{1,2}[-/]\d{1,2}[-/]\d{2,4})\b/,
    /\b(\d{4}[-/]\d{1,2}[-/]\d{1,2})\b/,
  ];
  for (const line of lines) {
    for (const re of datePatterns) {
      const m = line.match(re);
      if (m) {
        date = m[1].trim();
        break;
      }
    }
    if (date) break;
  }
  if (!date) date = todayFormatted();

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

  // Total (used only to infer price if needed)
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

  // Product name
  let product = "";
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
      product = line;
      break;
    }
  }

  if (!product) {
    const candidate = lines.find(
      (l) =>
        l.length > 2 &&
        /[a-zA-Z]/.test(l) &&
        !/^[\d\s.,]+$/.test(l)
    );
    product = candidate || "Unknown Item";
  }

  const allValues = [...new Set(moneyHits.map((h) => h.value))].sort(
    (a, b) => a - b
  );

  if (total === null && allValues.length > 0) {
    total = Math.max(...allValues);
  }

  if (price === null && total !== null && vat > 0) {
    const inferred = Math.round((total - vat) * 100) / 100;
    if (inferred > 0) price = inferred;
  }

  if (price === null && total !== null && vat === 0) {
    price = total;
  }

  if (price === null && allValues.length >= 1) {
    price =
      allValues.length >= 2
        ? allValues[allValues.length - 2]
        : allValues[0];
  }

  if (price === null) price = 0;

  price = Math.round(price * 100) / 100;
  const vatAmount = Math.round(vat * 100) / 100;

  return {
    date,
    product: product.slice(0, 200),
    price,
    vat: vatAmount,
  };
}
