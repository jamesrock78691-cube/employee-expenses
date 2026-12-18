import { NextRequest, NextResponse } from "next/server";
import {
  getRecentReceipts,
  validateSheetId,
  validateTabName,
} from "@/lib/google-sheets";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sheetId, tabName, limit } = body as {
      sheetId?: string;
      tabName?: string;
      limit?: number;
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

    const rows = await getRecentReceipts(
      sheetId,
      tabName.trim(),
      Math.min(limit || 20, 50)
    );

    return NextResponse.json({
      success: true,
      rows,
    });
  } catch (err) {
    console.error("History error:", err);
    const message =
      err instanceof Error ? err.message : "Failed to load history";
    let userMessage = message;
    if (message.includes("credentials")) {
      userMessage =
        "Server Google credentials are not configured. Contact the website owner.";
    } else if (message.includes("permission") || message.includes("403")) {
      userMessage =
        "Permission denied. Share your Google Sheet with the service account as Editor.";
    }

    return NextResponse.json(
      { success: false, error: userMessage },
      { status: 500 }
    );
  }
}
