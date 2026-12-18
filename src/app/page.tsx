"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { processReceiptFile } from "@/lib/client-ocr";
import type { ReceiptData, SavedReceipt, SheetSettings } from "@/lib/types";

const SETTINGS_KEY = "receipt_to_sheets_settings";
const HISTORY_KEY = "receipt_to_sheets_history";
const ENTERED_KEY = "ehea_app_entered";

function todayFormatted(): string {
  const d = new Date();
  const months = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  return `${d.getDate()}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

const emptyData: ReceiptData = {
  date: todayFormatted(),
  product: "",
  price: 0,
  vat: 0,
};

export default function HomePage() {
  const [entered, setEntered] = useState(false);
  const [settings, setSettings] = useState<SheetSettings | null>(null);
  const [editSettings, setEditSettings] = useState(false);
  const [sheetIdInput, setSheetIdInput] = useState("");
  const [tabNameInput, setTabNameInput] = useState("Sheet1");
  const [settingsMsg, setSettingsMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [status, setStatus] = useState<string>("");
  const [rawText, setRawText] = useState<string>("");
  const [extracted, setExtracted] = useState<ReceiptData>(emptyData);
  const [editingExisting, setEditingExisting] = useState<SavedReceipt | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [history, setHistory] = useState<SavedReceipt[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(ENTERED_KEY) === "1") setEntered(true);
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
      if (h) setHistory(JSON.parse(h) as SavedReceipt[]);
    } catch {
      // ignore
    }
  }, []);

  const enterApp = () => {
    sessionStorage.setItem(ENTERED_KEY, "1");
    setEntered(true);
  };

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
    setExtracted({ ...emptyData, date: todayFormatted() });
    setEditingExisting(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (f.type.startsWith("image/")) setPreviewUrl(URL.createObjectURL(f));
    else setPreviewUrl(null);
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
    if (!extracted.product.trim()) {
      setSaveMsg({ type: "err", text: "Product is required." });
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
        const updated: SavedReceipt = { ...editingExisting, ...extracted, savedAt: new Date().toISOString() };
        const newHistory = history.map((h) => (h.id === editingExisting.id ? updated : h));
        setHistory(newHistory);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(newHistory));
        setSaveMsg({ type: "ok", text: `Updated row ${editingExisting.rowNumber} successfully.` });
        setEditingExisting(null);
      } else {
        const res = await fetch("/api/sheets/append", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sheetId: settings.sheetId, tabName: settings.tabName, data: extracted }),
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
        setSaveMsg({ type: "ok", text: `Saved to Google Sheets (row ${json.rowNumber}).` });
        setFile(null);
        setPreviewUrl(null);
        setExtracted({ ...emptyData, date: todayFormatted() });
        setRawText("");
        setStatus("");
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    } catch (err) {
      setSaveMsg({ type: "err", text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (item: SavedReceipt) => {
    setEditingExisting(item);
    setExtracted({ date: item.date, product: item.product, price: item.price, vat: item.vat });
    setFile(null);
    setPreviewUrl(null);
    setRawText("");
    setStatus("Editing previously saved entry. Change values and click Update.");
    setSaveMsg(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const cancelEdit = () => {
    setEditingExisting(null);
    setExtracted({ ...emptyData, date: todayFormatted() });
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
        body: JSON.stringify({ sheetId: settings.sheetId, tabName: settings.tabName, limit: 20 }),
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
    if (field === "date" || field === "product") {
      setExtracted((p) => ({ ...p, [field]: value }));
      return;
    }
    const num = parseFloat(value);
    if (isNaN(num) && value !== "" && value !== "-") return;
    setExtracted((p) => ({ ...p, [field]: isNaN(num) ? 0 : num }));
  };

  if (!entered) {
    return (
      <div className="min-h-screen bg-black flex flex-col items-center justify-center px-6 relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_rgba(255,102,0,0.12)_0%,_transparent_60%)]" />
        <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-orange-500 to-transparent opacity-60" />
        <div className="relative z-10 flex flex-col items-center text-center max-w-lg">
          <div className="mb-8 select-none">
            <div className="text-5xl md:text-6xl font-black tracking-tight">
              <span className="text-orange-500">E</span>
              <span className="text-slate-300">H</span>
            </div>
            <div className="mt-2 text-2xl md:text-3xl font-bold">
              <span className="text-orange-500">Efficient</span>{" "}
              <span className="text-slate-300">Homes</span>
            </div>
            <div className="text-slate-500 text-sm md:text-base mt-1 tracking-wide">
              Energy Advisors UK
            </div>
          </div>
          <p className="text-slate-400 text-sm md:text-base mb-2 tracking-wide">
            Employee Expense Tracker
          </p>
          <p className="text-slate-500 text-xs mb-10 max-w-sm">
            Upload receipts, extract Date · Product · Price · VAT, and save to Google Sheets.
          </p>
          <button
            onClick={enterApp}
            className="group px-10 py-3.5 rounded-full font-semibold text-white text-sm tracking-wide bg-gradient-to-r from-orange-600 to-orange-500 hover:from-orange-500 hover:to-orange-400 shadow-lg shadow-orange-500/30 transition-all duration-300 hover:scale-[1.03]"
          >
            Open Tool <span className="ml-1 group-hover:translate-x-1 inline-block transition-transform">→</span>
          </button>
        </div>
        <p className="absolute bottom-6 text-[11px] text-slate-600 tracking-wider">
          EFFICIENT HOMES · ENERGY ADVISORS UK
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-white to-orange-50/40">
      <header className="border-b border-slate-200/80 bg-white/90 backdrop-blur-md sticky top-0 z-20 shadow-sm">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-xl font-black leading-none">
                <span className="text-orange-500">E</span>
                <span className="text-slate-700">H</span>
              </span>
              <div className="leading-tight">
                <div className="text-[11px] font-bold text-slate-700">
                  <span className="text-orange-500">Efficient</span> Homes
                </div>
                <div className="text-[9px] text-slate-400">Energy Advisors UK</div>
              </div>
            </div>
            <div className="min-w-0 hidden sm:block border-l border-slate-200 pl-3">
              <h1 className="text-sm font-semibold text-slate-800 tracking-tight">Expense Tracker</h1>
              <p className="text-[11px] text-slate-500">Receipts → Google Sheets</p>
            </div>
          </div>
          {settings && !editSettings && (
            <button
              onClick={() => setEditSettings(true)}
              className="text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 transition shrink-0"
            >
              Settings
            </button>
          )}
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-6 space-y-5">
        {(!settings || editSettings) && (
          <section className="bg-white rounded-2xl shadow-md border border-slate-100 p-5 space-y-4">
            <h2 className="font-semibold text-slate-800 text-lg flex items-center gap-2">
              <span className="w-1.5 h-5 rounded-full bg-orange-500" />
              Google Sheet Settings
            </h2>
            <p className="text-sm text-slate-500">
              Enter once. Share the sheet with the service account as <strong>Editor</strong>.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Google Sheet ID</label>
                <input
                  type="text"
                  value={sheetIdInput}
                  onChange={(e) => setSheetIdInput(e.target.value)}
                  placeholder="from the sheet URL"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-orange-400/50 focus:border-orange-400 outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Tab / Sheet name</label>
                <input
                  type="text"
                  value={tabNameInput}
                  onChange={(e) => setTabNameInput(e.target.value)}
                  placeholder="November26"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-orange-400/50 focus:border-orange-400 outline-none text-sm"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={saveSettings} className="px-4 py-2.5 rounded-xl bg-orange-500 text-white font-medium text-sm hover:bg-orange-600 transition">
                Save Settings
              </button>
              {settings && (
                <button
                  onClick={() => {
                    setEditSettings(false);
                    setSheetIdInput(settings.sheetId);
                    setTabNameInput(settings.tabName);
                  }}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50"
                >
                  Cancel
                </button>
              )}
            </div>
            {settingsMsg && (
              <p className={`text-sm ${settingsMsg.type === "ok" ? "text-emerald-600" : "text-red-600"}`}>{settingsMsg.text}</p>
            )}
          </section>
        )}

        {settings && !editSettings && (
          <div className="text-xs text-slate-500 bg-white border border-slate-100 rounded-xl px-3 py-2 flex flex-wrap gap-x-4 gap-y-1 shadow-sm">
            <span>Sheet: <code className="bg-slate-50 px-1.5 py-0.5 rounded">{settings.sheetId.slice(0, 12)}…</code></span>
            <span>Tab: <strong>{settings.tabName}</strong></span>
          </div>
        )}

        <section className="bg-white rounded-2xl shadow-md border border-slate-100 p-5 space-y-4">
          <h2 className="font-semibold text-slate-800 text-lg flex items-center gap-2">
            <span className="w-1.5 h-5 rounded-full bg-orange-500" />
            {editingExisting ? "Edit Saved Receipt" : "Upload Receipt"}
          </h2>

          {!editingExisting && (
            <>
              <div
                className="border-2 border-dashed border-slate-200 rounded-xl p-6 text-center hover:border-orange-300 hover:bg-orange-50/30 transition cursor-pointer"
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
                  <img src={previewUrl} alt="Receipt preview" className="max-h-48 mx-auto rounded-lg object-contain" />
                ) : file ? (
                  <p className="text-slate-600 text-sm">📄 {file.name} ({(file.size / 1024).toFixed(1)} KB)</p>
                ) : (
                  <div>
                    <p className="text-slate-600 font-medium">Click or drop a receipt</p>
                    <p className="text-xs text-slate-400 mt-1">JPG, PNG, WEBP or PDF</p>
                  </div>
                )}
              </div>
              {file && (
                <button
                  onClick={runOcr}
                  disabled={processing}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-500 text-white font-semibold hover:from-emerald-500 hover:to-emerald-400 disabled:opacity-60 transition"
                >
                  {processing ? "Reading receipt…" : "Read Receipt"}
                </button>
              )}
            </>
          )}

          {status && (
            <p className="text-sm text-slate-600 bg-slate-50 rounded-lg px-3 py-2 border border-slate-100">{status}</p>
          )}

          {(extracted.product || extracted.price > 0 || editingExisting) && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <h3 className="text-sm font-medium text-slate-700">Extracted Data (editable)</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Date</label>
                  <input type="text" value={extracted.date} onChange={(e) => onFieldChange("date", e.target.value)} placeholder="17-Dec-2026" className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:ring-2 focus:ring-orange-400/50 outline-none text-sm" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Product</label>
                  <input type="text" value={extracted.product} onChange={(e) => onFieldChange("product", e.target.value)} placeholder="Diesel" className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:ring-2 focus:ring-orange-400/50 outline-none text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Price (ex-VAT)</label>
                  <input type="number" step="0.01" value={extracted.price || ""} onChange={(e) => onFieldChange("price", e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:ring-2 focus:ring-orange-400/50 outline-none text-sm" />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">VAT</label>
                  <input type="number" step="0.01" value={extracted.vat || ""} onChange={(e) => onFieldChange("vat", e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 focus:ring-2 focus:ring-orange-400/50 outline-none text-sm" />
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <button onClick={handleSave} disabled={saving || !settings} className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-orange-600 to-orange-500 text-white font-semibold text-sm hover:from-orange-500 hover:to-orange-400 disabled:opacity-60 transition">
                  {saving ? "Saving…" : editingExisting ? "Update in Google Sheets" : "Save to Google Sheets"}
                </button>
                {editingExisting && (
                  <button onClick={cancelEdit} className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50">Cancel</button>
                )}
              </div>
              {saveMsg && (
                <p className={`text-sm ${saveMsg.type === "ok" ? "text-emerald-600" : "text-red-600"}`}>{saveMsg.text}</p>
              )}
              {rawText && (
                <details className="text-xs text-slate-400">
                  <summary className="cursor-pointer hover:text-slate-600">Show raw OCR text</summary>
                  <pre className="mt-2 p-2 bg-slate-50 rounded-lg whitespace-pre-wrap max-h-40 overflow-auto border border-slate-100">{rawText}</pre>
                </details>
              )}
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl shadow-md border border-slate-100 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-slate-800 text-lg flex items-center gap-2">
              <span className="w-1.5 h-5 rounded-full bg-orange-500" />
              History
            </h2>
            {settings && (
              <button onClick={loadFromSheet} disabled={loadingHistory} className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                {loadingHistory ? "Loading…" : "Refresh from Sheet"}
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <p className="text-sm text-slate-400 py-4 text-center">No saved receipts yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {history.map((item) => (
                <li key={item.id} className="py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-800 truncate">{item.product}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {item.date} · Price {item.price.toFixed(2)} · VAT {item.vat.toFixed(2)} · Row {item.rowNumber}
                    </p>
                  </div>
                  <button onClick={() => startEdit(item)} className="shrink-0 text-xs px-2.5 py-1 rounded-lg bg-orange-50 text-orange-700 hover:bg-orange-100 border border-orange-100">Edit</button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <footer className="text-center text-xs text-slate-400 pb-8 space-y-1">
          <p>Columns: Date | Product | Price | VAT</p>
          <p className="text-slate-300">Efficient Homes · Energy Advisors UK</p>
        </footer>
      </main>
    </div>
  );
}
