import { NextRequest, NextResponse } from "next/server";
import {
  updateReceipt,
  validateSheetId,
  validateTabName,
} from "@/lib/google-sheets";
import type { ReceiptData } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sheetId, tabName, rowNumber, data } = body as {
      sheetId?: string;
      tabName?: string;
      rowNumber?: number;
      data?: ReceiptData;
    };

    if (!sheetId || !validateSheetId(sheetId)) {
      return NextResponse.json(
        { success: false, error: "Invalid Google Sheet ID" },
        { status: 400 }
      );
    }
    if (!tabName || !validateTabName(tabName)) {
      return NextResponse.json(
        { success: false, error: "Invalid sheet tab name" },
        { status: 400 }
      );
    }
    if (!rowNumber || typeof rowNumber !== "number" || rowNumber < 2) {
      return NextResponse.json(
        { success: false, error: "Invalid row number" },
        { status: 400 }
      );
    }
    if (
      !data ||
      typeof data.name !== "string" ||
      typeof data.price !== "number" ||
      typeof data.vatAmount !== "number" ||
      typeof data.totalAmount !== "number"
    ) {
      return NextResponse.json(
        { success: false, error: "Invalid receipt data" },
        { status: 400 }
      );
    }

    const cleanData: ReceiptData = {
      name: data.name.trim().slice(0, 200) || "Unknown Item",
      price: Math.round(Number(data.price) * 100) / 100,
      vatAmount: Math.round(Number(data.vatAmount) * 100) / 100,
      totalAmount: Math.round(Number(data.totalAmount) * 100) / 100,
    };

    await updateReceipt(sheetId, tabName.trim(), rowNumber, cleanData);

    return NextResponse.json({
      success: true,
      rowNumber,
      data: cleanData,
    });
  } catch (err) {
    console.error("Update error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to update Google Sheets";
    let userMessage = message;
    if (message.includes("credentials") || message.includes("GOOGLE_")) {
      userMessage =
        "Server Google credentials are not configured. Contact the website owner.";
    } else if (
      message.includes("permission") ||
      message.includes("403")
    ) {
      userMessage =
        "Permission denied. Share your Google Sheet with the service account email as Editor.";
    }

    return NextResponse.json(
      { success: false, error: userMessage },
      { status: 500 }
    );
  }
}
