"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { processReceiptFile } from "@/lib/client-ocr";
import type { ReceiptData, SavedReceipt, SheetSettings } from "@/lib/types";

const SETTINGS_KEY = "receipt_to_sheets_settings";
const HISTORY_KEY = "receipt_to_sheets_history";

const emptyData: ReceiptData = {
  name: "",
  price: 0,
  vatAmount: 0,
  totalAmount: 0,
};

export default function HomePage() {
  // Settings
  const [settings, setSettings] = useState<SheetSettings | null>(null);
  const [editSettings, setEditSettings] = useState(false);
  const [sheetIdInput, setSheetIdInput] = useState("");
  const [tabNameInput, setTabNameInput] = useState("Sheet1");
  const [settingsMsg, setSettingsMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Upload & OCR
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [rawText, setRawText] = useState<string>("");
  const [extracted, setExtracted] = useState<ReceiptData>(emptyData);
  const [editingExisting, setEditingExisting] = useState<SavedReceipt | null>(null);

  // Save
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // History
  const [history, setHistory] = useState<SavedReceipt[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Load settings & history from localStorage
  useEffect(() => {
    try {
      const s = localStorage.getItem(SETTINGS_KEY);
      if (s) {
        const parsed = JSON.parse(s) as SheetSettings;
        if (parsed.sheetId && parsed.tabName) {
          setSettings(parsed);
          setSheetIdInput(parsed.sheetId);
          setTabNameInput(parsed.tabName);
        }
      }
      const h = localStorage.getItem(HISTORY_KEY);
      if (h) {
        setHistory(JSON.parse(h) as SavedReceipt[]);
      }
    } catch {
      // ignore
    }
  }, []);

  const saveSettings = () => {
    const id = sheetIdInput.trim();
    const tab = tabNameInput.trim() || "Sheet1";
    if (!id || id.length < 20) {
      setSettingsMsg({ type: "err", text: "Please enter a valid Google Sheet ID (from the sheet URL)." });
      return;
    }
    const newSettings: SheetSettings = { sheetId: id, tabName: tab };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(newSettings));
    setSettings(newSettings);
    setEditSettings(false);
    setSettingsMsg({ type: "ok", text: "Settings saved. You only need to do this once." });
    setTimeout(() => setSettingsMsg(null), 4000);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFile(f);
    setSaveMsg(null);
    setRawText("");
    setExtracted(emptyData);
    setEditingExisting(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (f.type.startsWith("image/")) {
      setPreviewUrl(URL.createObjectURL(f));
    } else {
      setPreviewUrl(null);
    }
  };

  const runOcr = async () => {
    if (!file) return;
    setProcessing(true);
    setStatus("Reading receipt… this may take a few seconds");
    setSaveMsg(null);
    try {
      const result = await processReceiptFile(file);
      if (result.rawText) setRawText(result.rawText);
      if (result.success && result.data) {
        setExtracted(result.data);
        setStatus("Extraction complete. Review and edit if needed, then save.");
      } else {
        setStatus(result.error || "Extraction failed");
        if (result.data) setExtracted(result.data);
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "OCR error");
    } finally {
      setProcessing(false);
    }
  };

  const handleSave = async () => {
    if (!settings) {
      setSaveMsg({ type: "err", text: "Please configure Google Sheet settings first." });
      return;
    }
    if (!extracted.name.trim()) {
      setSaveMsg({ type: "err", text: "Name is required." });
      return;
    }

    setSaving(true);
    setSaveMsg(null);

    try {
      if (editingExisting) {
        const res = await fetch("/api/sheets/update", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sheetId: settings.sheetId,
            tabName: settings.tabName,
            rowNumber: editingExisting.rowNumber,
            data: extracted,
          }),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "Update failed");

        const updated: SavedReceipt = {
          ...editingExisting,
          ...extracted,
          savedAt: new Date().toISOString(),
        };
        const newHistory = history.map((h) =>
          h.id === editingExisting.id ? updated : h
        );
        setHistory(newHistory);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(newHistory));
        setSaveMsg({ type: "ok", text: `Updated row ${editingExisting.rowNumber} successfully.` });
        setEditingExisting(null);
      } else {
        const res = await fetch("/api/sheets/append", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sheetId: settings.sheetId,
            tabName: settings.tabName,
            data: extracted,
          }),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "Save failed");

        const entry: SavedReceipt = {
          id: uuidv4(),
          ...extracted,
          rowNumber: json.rowNumber,
          savedAt: new Date().toISOString(),
          sheetId: settings.sheetId,
          tabName: settings.tabName,
        };
        const newHistory = [entry, ...history].slice(0, 50);
        setHistory(newHistory);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(newHistory));
        setSaveMsg({
          type: "ok",
          text: `Saved to Google Sheets (row ${json.rowNumber}).`,
        });

        setFile(null);
        setPreviewUrl(null);
        setExtracted(emptyData);
        setRawText("");
        setStatus("");
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    } catch (err) {
      setSaveMsg({
        type: "err",
        text: err instanceof Error ? err.message : "Save failed",
      });
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (item: SavedReceipt) => {
    setEditingExisting(item);
    setExtracted({
      name: item.name,
      price: item.price,
      vatAmount: item.vatAmount,
      totalAmount: item.totalAmount,
    });
    setFile(null);
    setPreviewUrl(null);
    setRawText("");
    setStatus("Editing previously saved entry. Change values and click Update.");
    setSaveMsg(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const cancelEdit = () => {
    setEditingExisting(null);
    setExtracted(emptyData);
    setStatus("");
    setSaveMsg(null);
  };

  const loadFromSheet = useCallback(async () => {
    if (!settings) return;
    setLoadingHistory(true);
    try {
      const res = await fetch("/api/sheets/history", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sheetId: settings.sheetId,
          tabName: settings.tabName,
          limit: 20,
        }),
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.rows)) {
        const mapped: SavedReceipt[] = json.rows.map(
          (r: { rowNumber: number; data: ReceiptData }) => ({
            id: uuidv4(),
            ...r.data,
            rowNumber: r.rowNumber,
            savedAt: new Date().toISOString(),
            sheetId: settings.sheetId,
            tabName: settings.tabName,
          })
        );
        setHistory(mapped);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(mapped));
      }
    } catch {
      // silent
    } finally {
      setLoadingHistory(false);
    }
  }, [settings]);

  const onFieldChange = (field: keyof ReceiptData, value: string) => {
    if (field === "name") {
      setExtracted((p) => ({ ...p, name: value }));
      return;
    }
    const num = parseFloat(value);
    if (isNaN(num) && value !== "" && value !== "-") return;
    setExtracted((p) => {
      const next = { ...p, [field]: isNaN(num) ? 0 : num };
      if (field === "price" || field === "vatAmount") {
        next.totalAmount = Math.round((next.price + next.vatAmount) * 100) / 100;
      }
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-slate-100">
      <header className="border-b border-slate-200 bg-white/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-800 tracking-tight">
              Receipt → Google Sheets
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload · Extract · Save automatically
            </p>
          </div>
          {settings && !editSettings && (
            <button
              onClick={() => setEditSettings(true)}
              className="text-sm px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 transition"
            >
              Edit Settings
            </button>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        {(!settings || editSettings) && (
          <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
            <h2 className="font-semibold text-slate-800 text-lg">
              Google Sheet Settings
            </h2>
            <p className="text-sm text-slate-500">
              Enter once. Your Sheet ID and tab name are saved in this browser.
              Share the sheet with the service account email (provided by the site owner) as <strong>Editor</strong>.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Google Sheet ID
                </label>
                <input
                  type="text"
                  value={sheetIdInput}
                  onChange={(e) => setSheetIdInput(e.target.value)}
                  placeholder="e.g. 1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
                />
                <p className="text-xs text-slate-400 mt-1">
                  From the sheet URL: docs.google.com/spreadsheets/d/<strong>SHEET_ID</strong>/edit
                </p>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Tab / Sheet name
                </label>
                <input
                  type="text"
                  value={tabNameInput}
                  onChange={(e) => setTabNameInput(e.target.value)}
                  placeholder="Sheet1"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={saveSettings}
                className="px-4 py-2.5 rounded-xl bg-blue-600 text-white font-medium text-sm hover:bg-blue-700 transition"
              >
                Save Settings
              </button>
              {settings && (
                <button
                  onClick={() => {
                    setEditSettings(false);
                    setSheetIdInput(settings.sheetId);
                    setTabNameInput(settings.tabName);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-600 text-sm hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>
            {settingsMsg && (
              <p
                className={`text-sm ${
                  settingsMsg.type === "ok" ? "text-green-600" : "text-red-600"
                }`}
              >
                {settingsMsg.text}
              </p>
            )}
          </section>
        )}

        {settings && !editSettings && (
          <div className="text-xs text-slate-500 bg-slate-100 rounded-lg px-3 py-2 flex flex-wrap gap-x-4 gap-y-1">
            <span>
              Sheet: <code className="bg-white px-1 rounded">{settings.sheetId.slice(0, 12)}…</code>
            </span>
            <span>
              Tab: <strong>{settings.tabName}</strong>
            </span>
          </div>
        )}

        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-800 text-lg">
            {editingExisting ? "Edit Saved Receipt" : "Upload Receipt"}
          </h2>

          {!editingExisting && (
            <>
              <div
                className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center hover:border-blue-400 transition cursor-pointer"
                onClick={() => fileInputRef.current?.click()}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                  onChange={handleFileChange}
                  className="hidden"
                />
                {previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewUrl}
                    alt="Receipt preview"
                    className="max-h-48 mx-auto rounded-lg object-contain"
                  />
                ) : file ? (
                  <p className="text-slate-600 text-sm">
                    📄 {file.name} ({(file.size / 1024).toFixed(1)} KB)
                  </p>
                ) : (
                  <div>
                    <p className="text-slate-600 font-medium">Click or drop a receipt</p>
                    <p className="text-xs text-slate-400 mt-1">
                      JPG, PNG, WEBP or PDF
                    </p>
                  </div>
                )}
              </div>

              {file && (
                <button
                  onClick={runOcr}
                  disabled={processing}
                  className="w-full py-3 rounded-xl bg-emerald-600 text-white font-semibold hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed transition"
                >
                  {processing ? "Reading receipt…" : "Read Receipt"}
                </button>
              )}
            </>
          )}

          {status && (
            <p className="text-sm text-slate-600 bg-slate-50 rounded-lg px-3 py-2">
              {status}
            </p>
          )}

          {(extracted.name || extracted.price > 0 || editingExisting) && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h3 className="text-sm font-medium text-slate-700">
                Extracted Data (editable)
              </h3>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Name</label>
                <input
                  type="text"
                  value={extracted.name}
                  onChange={(e) => onFieldChange("name", e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    Price (ex-VAT)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={extracted.price || ""}
                    onChange={(e) => onFieldChange("price", e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    VAT Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={extracted.vatAmount || ""}
                    onChange={(e) => onFieldChange("vatAmount", e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 outline-none text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">
                    Total Amount
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={extracted.totalAmount || ""}
                    onChange={(e) => onFieldChange("totalAmount", e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 outline-none text-sm bg-slate-50"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-400">
                Total is auto-calculated as Price + VAT. You can override if needed.
              </p>

              <div className="flex gap-2 pt-1">
                <button
                  onClick={handleSave}
                  disabled={saving || !settings}
                  className="flex-1 py-2.5 rounded-xl bg-blue-600 text-white font-semibold text-sm hover:bg-blue-700 disabled:opacity-60 transition"
                >
                  {saving
                    ? "Saving…"
                    : editingExisting
                    ? "Update in Google Sheets"
                    : "Save to Google Sheets"}
                </button>
                {editingExisting && (
                  <button
                    onClick={cancelEdit}
                    className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-600 text-sm"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          )}

          {saveMsg && (
            <p
              className={`text-sm rounded-lg px-3 py-2 ${
                saveMsg.type === "ok"
                  ? "bg-green-50 text-green-700"
                  : "bg-red-50 text-red-700"
              }`}
            >
              {saveMsg.text}
            </p>
          )}

          {rawText && (
            <details className="text-xs text-slate-500">
              <summary className="cursor-pointer hover:text-slate-700">
                Show raw OCR text
              </summary>
              <pre className="mt-2 p-2 bg-slate-50 rounded max-h-40 overflow-auto whitespace-pre-wrap">
                {rawText}
              </pre>
            </details>
          )}
        </section>

        <section className="bg-white rounded-2xl shadow-sm border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-slate-800 text-lg">
              Saved Receipts History
            </h2>
            {settings && (
              <button
                onClick={loadFromSheet}
                disabled={loadingHistory}
                className="text-xs px-2.5 py-1 rounded-lg border border-slate-300 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingHistory ? "Loading…" : "Refresh from Sheet"}
              </button>
            )}
          </div>

          {history.length === 0 ? (
            <p className="text-sm text-slate-400 py-4 text-center">
              No saved receipts yet.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="py-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-800 truncate">
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Price {item.price.toFixed(2)} · VAT {item.vatAmount.toFixed(2)} · Total{" "}
                      <strong>{item.totalAmount.toFixed(2)}</strong>
                      {" · "}Row {item.rowNumber}
                    </p>
                  </div>
                  <button
                    onClick={() => startEdit(item)}
                    className="shrink-0 text-xs px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200"
                  >
                    Edit
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="text-center text-xs text-slate-400 pb-8 space-y-1">
          <p>
            One-time setup: enter Sheet ID & tab name → Save Settings → upload receipts.
          </p>
          <p>
            Columns in sheet: Name | Price | VAT Amount | Total Amount
          </p>
        </footer>
      </main>
    </div>
  );
}
