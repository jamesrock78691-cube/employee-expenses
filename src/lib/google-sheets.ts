import { google } from "googleapis";
import type { ReceiptData } from "./types";

function getAuth() {
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");

  if (!clientEmail || !privateKey) {
    throw new Error(
      "Google service account credentials are not configured. Set GOOGLE_CLIENT_EMAIL and GOOGLE_PRIVATE_KEY environment variables."
    );
  }

  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });

  return auth;
}

function getSheetsClient() {
  const auth = getAuth();
  return google.sheets({ version: "v4", auth });
}

export function validateSheetId(sheetId: string): boolean {
  return /^[a-zA-Z0-9-_]{20,}$/.test(sheetId.trim());
}

export function validateTabName(tabName: string): boolean {
  return tabName.trim().length > 0 && tabName.trim().length <= 100;
}

/**
 * Ensure the sheet has the correct header row.
 * Creates header if the sheet is empty.
 * Expected columns: Date | Product | Price | VAT
 */
export async function ensureHeaders(
  spreadsheetId: string,
  sheetName: string
): Promise<void> {
  const sheets = getSheetsClient();
  const range = `${sheetName}!A1:D1`;

  try {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range,
    });

    const values = res.data.values;
    if (!values || values.length === 0 || !values[0] || values[0].length === 0) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range,
        valueInputOption: "RAW",
        requestBody: {
          values: [["Date", "Product", "Price", "VAT"]],
        },
      });
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes("Unable to parse range") || message.includes("Unable to parse")) {
      await createSheetTab(spreadsheetId, sheetName);
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range: `${sheetName}!A1:D1`,
        valueInputOption: "RAW",
        requestBody: {
          values: [["Date", "Product", "Price", "VAT"]],
        },
      });
    } else {
      throw err;
    }
  }
}

async function createSheetTab(spreadsheetId: string, sheetName: string) {
  const sheets = getSheetsClient();
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: {
              title: sheetName,
            },
          },
        },
      ],
    },
  });
}

/**
 * Append a new receipt row. Returns the row number (1-based) of the new row.
 */
export async function appendReceipt(
  spreadsheetId: string,
  sheetName: string,
  data: ReceiptData
): Promise<number> {
  await ensureHeaders(spreadsheetId, sheetName);

  const sheets = getSheetsClient();
  const range = `${sheetName}!A:D`;

  const response = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: {
      values: [
        [
          data.date,
          data.product,
          data.price,
          data.vat,
        ],
      ],
    },
  });

  const updatedRange = response.data.updates?.updatedRange || "";
  const match = updatedRange.match(/![A-Z]+(\d+)/);
  if (match) {
    return parseInt(match[1], 10);
  }

  const getRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${sheetName}!A:A`,
  });
  return getRes.data.values?.length || 1;
}

/**
 * Update an existing row by row number (1-based, header is row 1).
 */
export async function updateReceipt(
  spreadsheetId: string,
  sheetName: string,
  rowNumber: number,
  data: ReceiptData
): Promise<void> {
  if (rowNumber < 2) {
    throw new Error("Cannot update header row");
  }

  const sheets = getSheetsClient();
  const range = `${sheetName}!A${rowNumber}:D${rowNumber}`;

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [
        [
          data.date,
          data.product,
          data.price,
          data.vat,
        ],
      ],
    },
  });
}

/**
 * Fetch recent rows for history (excluding header).
 */
export async function getRecentReceipts(
  spreadsheetId: string,
  sheetName: string,
  limit = 20
): Promise<{ rowNumber: number; data: ReceiptData }[]> {
  const sheets = getSheetsClient();
  const range = `${sheetName}!A:D`;

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range,
  });

  const values = res.data.values || [];
  if (values.length <= 1) return [];

  const dataRows = values.slice(1);
  const startIdx = Math.max(0, dataRows.length - limit);
  const recent = dataRows.slice(startIdx);

  return recent
    .map((row, i) => {
      const rowNumber = startIdx + i + 2;
      return {
        rowNumber,
        data: {
          date: String(row[0] ?? ""),
          product: String(row[1] ?? ""),
          price: parseFloat(String(row[2] ?? "0").replace(/[£$€,]/g, "")) || 0,
          vat: parseFloat(String(row[3] ?? "0").replace(/[£$€,]/g, "")) || 0,
        },
      };
    })
    .reverse();
}
