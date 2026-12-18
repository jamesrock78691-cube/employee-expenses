export interface ReceiptData {
  name: string;
  price: number;
  vatAmount: number;
  totalAmount: number;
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
