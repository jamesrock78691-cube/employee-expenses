"use client";

import { createWorker, type Worker } from "tesseract.js";
import { parseReceiptText } from "./ocr-parser";
import type { ExtractResult, ReceiptData } from "./types";

let workerPromise: Promise<Worker> | null = null;

async function getWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const worker = await createWorker("eng", 1, {
        logger: () => {}, // silent
      });
      return worker;
    })();
  }
  return workerPromise;
}

/**
 * Extract text from an image File using Tesseract.js
 */
export async function ocrImage(file: File): Promise<string> {
  const worker = await getWorker();
  const {
    data: { text },
  } = await worker.recognize(file);
  return text;
}

/**
 * Try to extract text from PDF. First attempt text extraction via pdfjs,
 * if sparse, render first page to canvas and OCR it.
 */
export async function extractFromPdf(file: File): Promise<string> {
  // Dynamic import to avoid SSR issues
  const pdfjs = await import("pdfjs-dist");

  // Set worker – use CDN for simplicity in browser
  pdfjs.GlobalWorkerOptions.workerSrc = `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjs.version}/pdf.worker.min.mjs`;

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;

  // Try text content from first few pages
  let fullText = "";
  const maxPages = Math.min(pdf.numPages, 3);
  for (let i = 1; i <= maxPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    fullText += pageText + "\n";
  }

  // If we got reasonable text, use it
  const cleaned = fullText.replace(/\s+/g, " ").trim();
  if (cleaned.length > 40 && /[0-9]/.test(cleaned)) {
    return fullText;
  }

  // Fallback: render first page to canvas and OCR
  const page = await pdf.getPage(1);
  const viewport = page.getViewport({ scale: 2.0 });
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create canvas context");

  // pdfjs RenderParameters expects canvasContext + viewport (not `canvas`)
  await page.render({
    canvasContext: ctx,
    viewport,
  }).promise;

  // Convert canvas to blob then OCR
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob failed"))),
      "image/png"
    );
  });
  const imgFile = new File([blob], "page.png", { type: "image/png" });
  return ocrImage(imgFile);
}

/**
 * Main entry: process a receipt file (image or PDF) and return structured data.
 */
export async function processReceiptFile(file: File): Promise<ExtractResult> {
  try {
    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");

    let text: string;
    if (isPdf) {
      text = await extractFromPdf(file);
    } else {
      // Image
      const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
      if (!allowed.includes(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
        return {
          success: false,
          error: "Unsupported file type. Please upload JPG, PNG, WEBP or PDF.",
        };
      }
      text = await ocrImage(file);
    }

    if (!text || text.trim().length < 5) {
      return {
        success: false,
        error: "Could not read any text from the receipt. Try a clearer image.",
        rawText: text,
      };
    }

    const data = parseReceiptText(text);

    // Basic sanity
    if (data.price === 0 && data.totalAmount === 0) {
      return {
        success: false,
        error:
          "Could not identify price or total. Please enter the values manually.",
        rawText: text,
        data,
      };
    }

    return {
      success: true,
      data,
      rawText: text,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown OCR error";
    return {
      success: false,
      error: `OCR failed: ${message}`,
    };
  }
}

/**
 * Terminate the worker when no longer needed (optional cleanup).
 */
export async function terminateOcrWorker() {
  if (workerPromise) {
    const worker = await workerPromise;
    await worker.terminate();
    workerPromise = null;
  }
}
