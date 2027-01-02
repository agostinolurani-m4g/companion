"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import {
  bestMaxZoom,
  estimateArea,
  formatBytes,
  OFM_TILEJSON,
  offlineUrls,
  OFFLINE_VECTOR_ZOOMS,
  type OfflineArea,
  type OfflineBbox,
} from "@/lib/offline/area";
import {
  deleteFieldBundle,
  downloadFieldBundle,
  getOfflineMode,
  loadSavedFieldBundles,
  setOfflineMode,
  type OfflineFieldBundle,
} from "@/lib/offline/field-bundle";

type Progress = { id: string; done: number; total: number; bytes: number };

type SwMessage =
  | { type: "OFFLINE_AREAS"; areas: OfflineArea[]; downloading: string | null }
  | { type: "OFFLINE_PROGRESS"; id: string; done: number; total: number; bytes: number }
  | { type: "OFFLINE_DONE"; id: string; failed: number; bytes: number; areas: OfflineArea[] }
  | { type: "OFFLINE_CANCELLED"; id: string; areas: OfflineArea[] }
  | { type: "OFFLINE_BUSY"; id: string }
  | { type: "OFFLINE_APP"; ready: boolean };

function post(msg: unknown) {
  navigator.serviceWorker?.controller?.postMessage(msg);
}

/**
 * Pacchetto Mappe Offline da Campo:
 * scarica l'area visibile (carta vettoriale, DEM rilievo/curve, POI acqua/ripari/dirupi e
 * bollettino valanghe EAWS del giorno) tramite Service Worker (prod HTTPS) o Cache API diretta.
 */
export default function OfflineAreasPanel({
  getViewBbox,
  onFlyTo,
}: {
  getViewBbox: () => OfflineBbox | null;
  onFlyTo: (b: OfflineBbox) => void;
}) {
  const [swReady, setSwReady] = useState(false);
  const [cacheReady, setCacheReady] = useState(false);
  const [swAreas, setSwAreas] = useState<OfflineArea[]>([]);
  const [fieldBundles, setFieldBundles] = useState<OfflineFieldBundle[]>([]);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [view, setView] = useState<OfflineBbox | null>(null);
  const [includePois, setIncludePois] = useState(true);
  const [includeAvalanche, setIncludeAvalanche] = useState(true);
  const [offlineOn, setOfflineOn] = useState(false);
  /** L'app stessa si apre senza rete (null: non ancora noto). */
  const [appReady, setAppReady] = useState<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const hasSw = typeof navigator !== "undefined" && "serviceWorker" in navigator && !!navigator.serviceWorker.controller;
    const hasCache = typeof caches !== "undefined";
    setSwReady(hasSw);
    setCacheReady(hasCache);
    setView(getViewBbox());
    setFieldBundles(loadSavedFieldBundles());
    setOfflineOn(getOfflineMode());

    if (!hasSw) return;
    const onMsg = (ev: MessageEvent<SwMessage>) => {
      const d = ev.data;
      if (!d || typeof d !== "object") return;
      if (d.type === "OFFLINE_AREAS") {
        setSwAreas(d.areas);
        if (!d.downloading) setProgress(null);
      } else if (d.type === "OFFLINE_PROGRESS") setProgress({ id: d.id, done: d.done, total: d.total, bytes: d.bytes });
      else if (d.type === "OFFLINE_DONE") {
        setSwAreas(d.areas);
        setProgress(null);
        setMsg(
          d.failed
            ? `Area salvata (${formatBytes(d.bytes)}), ${d.failed} file non scaricati: riprova online.`
            : `Pacchetto salvato: ${formatBytes(d.bytes)}.`,
        );
      } else if (d.type === "OFFLINE_CANCELLED") {
        setSwAreas(d.areas);
        setProgress(null);
        setMsg("Download annullato.");
      } else if (d.type === "OFFLINE_BUSY") setMsg("C'è già un download in corso.");
      else if (d.type === "OFFLINE_APP") setAppReady(d.ready);
    };
    navigator.serviceWorker.addEventListener("message", onMsg);
    post({ type: "OFFLINE_LIST" });
    return () => navigator.serviceWorker.removeEventListener("message", onMsg);
  }, [getViewBbox]);

  const plan = useMemo(() => {
    if (!view) return null;
    const maxZoom = bestMaxZoom(view);
    return { maxZoom, ...estimateArea(view, maxZoom) };
  }, [view]);

  const toggleOfflineMode = () => {
    const next = !offlineOn;
    setOfflineOn(next);
    setOfflineMode(next);
    setMsg(next ? "Modalità offline attiva: se la rete non risponde subito, usa i dati salvati." : "Modalità online ripristinata.");
  };

  const download = useCallback(async () => {
    const b = getViewBbox();
    if (!b) return;
    setMsg(null);
    const label = name.trim() || `Gita del ${new Date().toLocaleDateString("it-IT", { day: "numeric", month: "short" })}`;

    // Se è disponibile la Cache API (funziona sia in prod HTTPS sia in locale), scarichiamo il pacchetto campo completo
    if (cacheReady) {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const id = `field-${Date.now().toString(36)}`;
      setProgress({ id, done: 0, total: 1, bytes: 0 });
      try {
        const { bundle, failed } = await downloadFieldBundle({
          name: label,
          bbox: b,
          includePois,
          includeAvalanche,
          signal: ctrl.signal,
          onProgress: (p) => setProgress({ id, ...p }),
        });
        setFieldBundles(loadSavedFieldBundles());
        setProgress(null);
        setName("");
        setMsg(
          failed > 0
            ? `Pacchetto salvato (${formatBytes(bundle.bytes)}), ${failed} file saltati.`
            : `Pacchetto campo salvato (${formatBytes(bundle.bytes)} · z${bundle.maxZoom}).`,
        );
      } catch (e) {
        setProgress(null);
        if ((e as Error)?.name === "AbortError") setMsg("Download annullato.");
        else setMsg(e instanceof Error ? e.message : "Download non riuscito");
      } finally {
        abortRef.current = null;
      }
      return;
    }

    // Fallback Service Worker legacy
    if (swReady) {
      try {
        const tj = (await fetch(OFM_TILEJSON).then((r) => r.json())) as { tiles?: string[] };
        const tpl = tj.tiles?.[0];
        if (!tpl) throw new Error("Catalogo della mappa non disponibile");
        const maxZoom = bestMaxZoom(b);
        const urls = offlineUrls(b, maxZoom, tpl);
        const id = `area-${Date.now().toString(36)}`;
        void navigator.storage?.persist?.().catch(() => false);
        setProgress({ id, done: 0, total: urls.length, bytes: 0 });
        post({ type: "OFFLINE_DOWNLOAD", area: { id, name: label, bbox: b, minZoom: OFFLINE_VECTOR_ZOOMS.min, maxZoom }, urls });
        setName("");
      } catch (e) {
        setMsg(e instanceof Error ? e.message : "Download non riuscito");
      }
    }
  }, [getViewBbox, name, cacheReady, swReady, includePois, includeAvalanche]);

  const cancelDownload = () => {
    if (abortRef.current) abortRef.current.abort();
    else post({ type: "OFFLINE_CANCEL" });
  };

  if (!swReady && !cacheReady) {
    return (
      <p className="px-1 text-[11.5px] text-[color:var(--hmr-muted)]">
        Cache offline non supportata in questo contesto browser. Apri l&apos;app via HTTPS o su localhost.
      </p>
    );
  }

  return (
    <div className="space-y-2.5 px-1 text-[12px]">
      <div className="flex items-center justify-between gap-2 rounded-lg border border-[color:var(--hmr-border)]/70 bg-[color:var(--hmr-elev)]/60 px-2.5 py-1.5">
        <div className="min-w-0">
          <p className="text-[12px] font-semibold">Modalità offline da campo</p>
          <p className="text-[11px] text-[color:var(--hmr-muted)]">Evita timeout bloccanti in valli senza rete</p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={offlineOn}
          onClick={toggleOfflineMode}
          className={`relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full transition-colors after:absolute after:-inset-3 after:content-[''] ${
            offlineOn ? "bg-[color:var(--hmr-accent)]" : "bg-[color:var(--hmr-border)]"
          }`}
        >
          <span
            className={`h-[16px] w-[16px] rounded-full bg-white shadow transition-transform ${
              offlineOn ? "translate-x-[18px]" : "translate-x-[2px]"
            }`}
          />
        </button>
      </div>

      {appReady !== null ? (
        <p className="text-[11.5px] text-[color:var(--hmr-muted)]" role="status">
          {appReady
            ? "App pronta: si apre anche senza rete."
            : "App non ancora pronta per l'uso senza rete: resta su questa pagina con la connessione attiva."}
        </p>
      ) : null}

      {plan ? (
        <p className="text-[11.5px] text-[color:var(--hmr-muted)]">
          Area visibile: <strong>~{formatBytes(plan.bytes)}</strong> · dettaglio fino a z{plan.maxZoom}
          {plan.maxZoom < 14 ? " (avvicina lo zoom per più dettaglio)" : ""}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-x-3 gap-y-0 text-[12px] text-[color:var(--hmr-muted)]">
        <label className="flex min-h-[40px] cursor-pointer items-center gap-2">
          <input type="checkbox" className="h-5 w-5 shrink-0" checked={includePois} onChange={(e) => setIncludePois(e.target.checked)} />
          POI acqua / ripari / dirupi
        </label>
        <label className="flex min-h-[40px] cursor-pointer items-center gap-2">
          <input type="checkbox" className="h-5 w-5 shrink-0" checked={includeAvalanche} onChange={(e) => setIncludeAvalanche(e.target.checked)} />
          Bollettino EAWS del giorno
        </label>
      </div>

      {progress ? (
        <div className="space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-[color:var(--hmr-border)]">
            <div
              className="h-full bg-[color:var(--hmr-accent)] transition-[width]"
              style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] text-[color:var(--hmr-muted)]">
            <span>
              {progress.done}/{progress.total} file · {formatBytes(progress.bytes)}
            </span>
            <button type="button" className="-my-2 min-h-[44px] px-3 text-[12px] font-semibold text-[color:var(--hmr-danger)]" onClick={cancelDownload}>
              Annulla
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-1.5">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nome pacchetto (es. Adamello)"
            className="ui-input min-w-0 flex-1"
            enterKeyHint="done"
            autoComplete="off"
          />
          <button type="button" className="ui-btn ui-btn-sm shrink-0" onClick={() => void download()}>
            <Icon name="download" size={14} /> Scarica
          </button>
        </div>
      )}

      {msg ? <p className="text-[11px] text-[color:var(--hmr-muted)]">{msg}</p> : null}

      {fieldBundles.length > 0 || swAreas.length > 0 ? (
        <ul className="space-y-1">
          {fieldBundles.map((b) => (
            <li key={b.id} className="flex items-center gap-1.5 rounded-lg border border-[color:var(--hmr-border)]/50 px-2 py-1.5 hover:bg-[color:var(--hmr-elev)]">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onFlyTo(b.bbox)}>
                <span className="block truncate font-medium">{b.name}</span>
                <span className="block text-[11px] text-[color:var(--hmr-faint)]">
                  {formatBytes(b.bytes)} · z{b.maxZoom} · DEM
                  {b.includes.pois ? " · POI" : ""}
                  {b.includes.avalanche ? " · EAWS" : ""}
                </span>
                {b.avalancheValidUntil ? (
                  <span className="block text-[11px] text-[color:var(--hmr-muted)]">
                    Bollettino valido fino al {new Date(b.avalancheValidUntil).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="ui-icon-btn text-[color:var(--hmr-faint)] hover:text-[color:var(--hmr-danger)]"
                aria-label={`Elimina ${b.name}`}
                onClick={() => void deleteFieldBundle(b.id).then(setFieldBundles)}
              >
                <Icon name="trash" size={15} />
              </button>
            </li>
          ))}
          {swAreas.map((a) => (
            <li key={a.id} className="flex items-center gap-1.5 rounded-lg px-1 py-1 hover:bg-[color:var(--hmr-elev)]">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onFlyTo(a.bbox)}>
                <span className="block truncate font-medium">{a.name}</span>
                <span className="block text-[11px] text-[color:var(--hmr-faint)]">
                  {formatBytes(a.bytes)} · z{a.maxZoom} · {new Date(a.createdAt).toLocaleDateString("it-IT")}
                </span>
              </button>
              <button
                type="button"
                className="ui-icon-btn text-[color:var(--hmr-faint)] hover:text-[color:var(--hmr-danger)]"
                aria-label={`Elimina ${a.name}`}
                onClick={() => post({ type: "OFFLINE_DELETE", id: a.id })}
              >
                <Icon name="trash" size={15} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[11px] text-[color:var(--hmr-faint)]">
          Nessun pacchetto salvato. Inquadra la zona della gita e scaricalo col Wi‑Fi prima di partire.
        </p>
      )}
    </div>
  );
}
