export interface ReceiptData {
  date: string;
  product: string;
  price: number;
  vat: number;
}

export interface SheetSettings {
  sheetId: string;
  tabName: string;
}

export interface SavedReceipt extends ReceiptData {
  id: string;
  rowNumber: number;
  savedAt: string;
  sheetId: string;
  tabName: string;
}

export interface ExtractResult {
  success: boolean;
  data?: ReceiptData;
  rawText?: string;
  error?: string;
  confidence?: number;
}
