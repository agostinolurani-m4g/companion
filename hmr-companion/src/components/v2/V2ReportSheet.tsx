"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UserRouteActivity } from "@/lib/sports";
import {
  REPORT_DESCRIPTION_MAX,
  REPORT_DETAIL_FIELDS,
  REPORT_KIND_COLORS,
  REPORT_KIND_EMOJI,
  REPORT_KIND_LABELS,
  formatReportDetails,
  reportStatusInfo,
  sortKindsForSport,
  type FieldReportKind,
  type ReportDetails,
} from "@/lib/field-reports";
import V2CertBadge, { V2CertAuthorNote } from "@/components/v2/V2CertBadge";
import { enqueueReport, isNetworkError, startOutboxAutoFlush } from "@/lib/report-outbox";

type ReportDto = {
  id: string;
  author: string;
  kind: FieldReportKind;
  kind_label: string;
  description: string;
  confirmation_count: number;
  verified: boolean;
  status: string;
  viewer_confirmed?: boolean;
  photo_url?: string | null;
  lng?: number;
  lat?: number;
  created_at?: number;
  expires_at?: number | null;
  details?: ReportDetails | null;
  last_confirmed_at?: number | null;
  resolve_votes?: number;
  viewer_resolve_voted?: boolean;
  viewer_is_admin?: boolean;
};

type Props = {
  report: ReportDto | null;
  isSelf: boolean;
  onClose: () => void;
  onConfirm: (id: string) => Promise<void>;
  onResolve: (id: string) => Promise<void>;
  /** Chiamata dopo modifica/eliminazione/nascondi (es. per ricaricare la mappa). */
  onChanged?: () => void;
};

type CreateProps = {
  lng: number;
  lat: number;
  onClose: () => void;
  onCreated: () => void;
  /** Precompilazione (es. da un'uscita importata): l'utente può cambiare tutto. */
  initialKind?: FieldReportKind;
  initialDescription?: string;
  /** Contesto mostrato sotto il titolo (es. "Dalla tua uscita del 3 nov"). */
  contextLabel?: string;
  /** Sport di contesto: ordina i tipi mettendo prima quelli rilevanti. */
  sport?: UserRouteActivity;
  /** Precisione GPS (m) della posizione passata, se nota. */
  accuracyM?: number | null;
};

type NearbyDto = ReportDto & { distance_m: number };

const SHEET =
  "fixed inset-0 z-50 flex items-end justify-center bg-black/50";
const PANEL =
  "max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-[color:var(--hmr-text)]";
const BTN_PRIMARY =
  "min-h-11 w-full rounded-xl bg-[color:var(--hmr-accent)] px-4 text-sm font-semibold text-[color:var(--hmr-accent-ink)] disabled:opacity-50";
const BTN_SECONDARY =
  "min-h-11 w-full rounded-xl border border-[color:var(--hmr-border)] px-4 text-sm font-medium disabled:opacity-50";
const BTN_CLOSE = "min-h-11 min-w-11 rounded-lg px-2 text-sm text-[color:var(--hmr-muted)]";
const FIELD =
  "w-full rounded-xl border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base";

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
      });
}

/* ---------------- Campi dettaglio per tipo ---------------- */

function DetailsFields({
  kind,
  value,
  onChange,
}: {
  kind: FieldReportKind;
  value: ReportDetails;
  onChange: (v: ReportDetails) => void;
}) {
  const fields = REPORT_DETAIL_FIELDS[kind];
  if (!fields?.length) return null;
  const set = (key: string, v: string | number | null) => {
    const next = { ...value };
    if (v == null || v === "") delete next[key];
    else next[key] = v;
    onChange(next);
  };
  return (
    <div className="mt-3 space-y-3">
      {fields.map((f) => (
        <div key={f.key}>
          <p className="text-[13px] font-medium text-[color:var(--hmr-muted)]">{f.label}</p>
          {f.type === "enum" ? (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {f.options.map((o) => {
                const on = value[f.key] === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set(f.key, on ? null : o.value)}
                    className={
                      on
                        ? "min-h-11 rounded-full bg-[color:var(--hmr-accent)] px-3.5 text-[13px] font-semibold text-[color:var(--hmr-accent-ink)]"
                        : "min-h-11 rounded-full border border-[color:var(--hmr-border)] px-3.5 text-[13px]"
                    }
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                min={f.min}
                max={f.max}
                value={value[f.key] ?? ""}
                onChange={(e) => set(f.key, e.target.value === "" ? null : Number(e.target.value))}
                className={`${FIELD} !w-32 min-h-11`}
              />
              {f.unit ? <span className="text-[13px] text-[color:var(--hmr-muted)]">{f.unit}</span> : null}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/* ---------------- Stato coda offline ---------------- */

export { useReportOutbox, V2ReportOutboxBanner } from "@/components/v2/V2ReportOutboxBanner";

/* ---------------- Creazione ---------------- */

type GpsPos = { lng: number; lat: number; accuracy: number | null };

export function V2ReportCreateSheet({
  lng,
  lat,
  onClose,
  onCreated,
  initialKind,
  initialDescription,
  contextLabel,
  sport,
  accuracyM,
}: CreateProps) {
  const kinds = useMemo(() => sortKindsForSport(sport), [sport]);
  const [kind, setKind] = useState<FieldReportKind | null>(initialKind ?? null);
  const [details, setDetails] = useState<ReportDetails>({});
  const [description, setDescription] = useState(initialDescription ?? "");
  const [pos, setPos] = useState<GpsPos>({ lng, lat, accuracy: accuracyM ?? null });
  const [locating, setLocating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [nearby, setNearby] = useState<NearbyDto[] | null>(null);
  const [queued, setQueued] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Il reinvio automatico parte anche se il banner non è montato.
  useEffect(() => startOutboxAutoFlush(), []);

  useEffect(() => {
    if (!photo) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const pickPhoto = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) {
      setErr("Foto troppo grande (max 5 MB)");
      return;
    }
    setErr(null);
    setPhoto(f);
  };

  const pickKind = (k: FieldReportKind) => {
    setKind(k);
    setDetails({});
    setNearby(null);
  };

  const locate = () => {
    if (!navigator.geolocation) {
      setErr("Posizione non disponibile su questo dispositivo");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPos({ lng: p.coords.longitude, lat: p.coords.latitude, accuracy: Math.round(p.coords.accuracy) });
        setNearby(null);
        setLocating(false);
      },
      () => {
        setErr("Non riesco a leggere la posizione GPS");
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  };

  const doSubmit = useCallback(async () => {
    if (!kind) return;
    setBusy(true);
    setErr(null);
    const id = newId();
    const payload = {
      lng: pos.lng,
      lat: pos.lat,
      kind,
      description: description.trim(),
      details: Object.keys(details).length ? details : null,
    };
    const queueIt = async () => {
      await enqueueReport(id, payload, photo);
      setQueued(true);
    };
    try {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        await queueIt();
        return;
      }
      let res: Response;
      try {
        if (photo) {
          const fd = new FormData();
          fd.append("lng", String(pos.lng));
          fd.append("lat", String(pos.lat));
          fd.append("kind", kind);
          fd.append("description", payload.description);
          if (payload.details) fd.append("details", JSON.stringify(payload.details));
          fd.append("client_id", id);
          fd.append("file", photo);
          res = await fetch("/api/v2/reports", { method: "POST", body: fd });
        } else {
          res = await fetch("/api/v2/reports", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...payload, client_id: id }),
          });
        }
      } catch (e) {
        if (isNetworkError(e)) {
          await queueIt();
          return;
        }
        throw e;
      }
      if (res.status >= 500 || res.status === 408 || res.status === 429) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (res.status === 429) throw new Error(data.error ?? "Troppe segnalazioni, riprova più tardi");
        await queueIt();
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Invio fallito");
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [kind, pos, description, details, photo, onCreated]);

  /** Prima dell'invio cerca duplicati vicini dello stesso tipo. */
  const submit = async () => {
    if (!kind) {
      setErr("Scegli il tipo di segnalazione");
      return;
    }
    if (nearby === null && navigator.onLine !== false) {
      setBusy(true);
      try {
        const res = await fetch(`/api/v2/reports/nearby?lng=${pos.lng}&lat=${pos.lat}&kind=${kind}`);
        if (res.ok) {
          const data = (await res.json()) as { reports: NearbyDto[] };
          if (data.reports.length) {
            setNearby(data.reports);
            setBusy(false);
            return;
          }
        }
      } catch {
        /* offline o errore: procedi con l'invio */
      }
      setBusy(false);
    }
    await doSubmit();
  };

  const confirmExisting = async (id: string) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/v2/reports/${encodeURIComponent(id)}/confirm`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Conferma non riuscita");
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (queued) {
    return (
      <div className={SHEET}>
        <div className={PANEL} role="dialog" aria-modal="true" aria-label="Segnalazione in coda">
          <p className="text-3xl" aria-hidden>
            ⏳
          </p>
          <h2 className="mt-2 text-base font-semibold">In attesa di invio</h2>
          <p className="mt-1 text-sm text-[color:var(--hmr-muted)]">
            Sei offline o la rete è debole. La segnalazione è salvata sul telefono e verrà inviata da sola appena
            torni online.
          </p>
          <button type="button" onClick={onCreated} className={`${BTN_PRIMARY} mt-4`}>
            Ok
          </button>
        </div>
      </div>
    );
  }

  const accuracyLabel =
    pos.accuracy == null ? null : pos.accuracy <= 25 ? "buona" : pos.accuracy <= 100 ? "media" : "scarsa";

  return (
    <div className={SHEET}>
      <div className={PANEL} role="dialog" aria-modal="true" aria-label="Nuova segnalazione">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Nuova segnalazione</h2>
          <button type="button" onClick={onClose} className={BTN_CLOSE}>
            Chiudi
          </button>
        </div>

        <div className="mt-1 flex items-center justify-between gap-2 text-[13px] text-[color:var(--hmr-muted)]">
          <p>
            {contextLabel ? `${contextLabel} · ` : ""}
            {pos.lat.toFixed(5)}, {pos.lng.toFixed(5)}
            {pos.accuracy != null ? ` · ±${pos.accuracy} m (${accuracyLabel})` : ""}
          </p>
          <button
            type="button"
            onClick={locate}
            disabled={locating}
            className="min-h-11 shrink-0 px-2 text-[color:var(--hmr-accent)] disabled:opacity-50"
          >
            {locating ? "Cerco…" : "Usa il GPS"}
          </button>
        </div>

        {nearby ? (
          <div className="mt-3 rounded-xl border border-[color:var(--hmr-warn)] p-3">
            <p className="text-sm font-semibold">Già segnalato qui vicino</p>
            <p className="mt-0.5 text-[13px] text-[color:var(--hmr-muted)]">
              Confermare quella esistente la tiene attiva ed evita duplicati.
            </p>
            <ul className="mt-2 space-y-2">
              {nearby.map((n) => {
                const st = reportStatusInfo(n);
                return (
                  <li key={n.id} className="rounded-lg bg-[color:var(--hmr-elev)] p-2.5">
                    <p className="text-sm">
                      {REPORT_KIND_EMOJI[n.kind]} {n.kind_label} · a {n.distance_m} m
                    </p>
                    <p className="text-[13px] text-[color:var(--hmr-muted)]">
                      {st.label} · {n.confirmation_count} conferme
                      {n.description ? ` · ${n.description.slice(0, 80)}` : ""}
                    </p>
                    <button
                      type="button"
                      disabled={busy || n.viewer_confirmed}
                      onClick={() => void confirmExisting(n.id)}
                      className={`${BTN_PRIMARY} mt-2`}
                    >
                      {n.viewer_confirmed ? "Già confermata da te" : "Conferma quella esistente"}
                    </button>
                  </li>
                );
              })}
            </ul>
            <button type="button" disabled={busy} onClick={() => void doSubmit()} className={`${BTN_SECONDARY} mt-2`}>
              {busy ? "Invio…" : "Non è la stessa, pubblica comunque"}
            </button>
          </div>
        ) : (
          <>
            <p className="mt-3 text-[13px] font-medium text-[color:var(--hmr-muted)]">Cosa hai trovato?</p>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {kinds.map((k) => {
                const on = kind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickKind(k)}
                    style={on ? { borderColor: REPORT_KIND_COLORS[k], backgroundColor: `${REPORT_KIND_COLORS[k]}26` } : undefined}
                    className={`flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-xl border-2 px-1 py-1.5 text-center ${
                      on ? "" : "border-[color:var(--hmr-border)]"
                    }`}
                  >
                    <span className="text-xl leading-none" aria-hidden>
                      {REPORT_KIND_EMOJI[k]}
                    </span>
                    <span className="text-[11px] leading-tight">{REPORT_KIND_LABELS[k]}</span>
                  </button>
                );
              })}
            </div>

            {kind ? <DetailsFields kind={kind} value={details} onChange={setDetails} /> : null}

            <div className="mt-3">
              <textarea
                value={description}
                maxLength={REPORT_DESCRIPTION_MAX}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Descrizione breve (opzionale)"
                aria-label="Descrizione"
                rows={2}
                className={FIELD}
              />
              <p className="mt-0.5 text-right text-[11px] text-[color:var(--hmr-muted)]">
                {description.length}/{REPORT_DESCRIPTION_MAX}
              </p>
            </div>

            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
              className="hidden"
              onChange={(e) => {
                pickPhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            {photoPreview ? (
              <div className="mt-2 flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoPreview} alt="Anteprima foto" className="h-16 w-16 rounded-lg object-cover" />
                <div className="flex flex-col items-start text-[13px]">
                  <button type="button" onClick={() => fileRef.current?.click()} className="min-h-11 px-2 text-[color:var(--hmr-accent)]">
                    Cambia foto
                  </button>
                  <button type="button" onClick={() => setPhoto(null)} className="min-h-11 text-[color:var(--hmr-muted)]">
                    Rimuovi
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="mt-2 min-h-11 w-full rounded-xl border border-dashed border-[color:var(--hmr-border)] text-[13px] text-[color:var(--hmr-muted)]"
              >
                📷 Aggiungi una foto (opzionale)
              </button>
            )}

            <button
              type="button"
              disabled={busy || !kind}
              onClick={() => void submit()}
              className={`${BTN_PRIMARY} mt-3`}
            >
              {busy ? "Invio…" : kind ? "Pubblica segnalazione" : "Scegli il tipo"}
            </button>
          </>
        )}
        {err ? (
          <p role="alert" className="mt-2 text-[13px] text-[color:var(--hmr-danger)]">
            {err}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------- Scheda ---------------- */

const STATUS_STYLE: Record<string, string> = {
  active: "bg-[color:var(--hmr-warn)] text-black",
  verified: "bg-[color:var(--hmr-accent)] text-[color:var(--hmr-accent-ink)]",
  resolved: "bg-[color:var(--hmr-elev)] text-[color:var(--hmr-muted)]",
  expired: "bg-[color:var(--hmr-elev)] text-[color:var(--hmr-muted)]",
};

export default function V2ReportSheet({
  report,
  isSelf,
  onClose,
  onConfirm,
  onResolve,
  onChanged,
}: Props) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editDesc, setEditDesc] = useState("");
  const [editDetails, setEditDetails] = useState<ReportDetails>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!report) return null;
  const st = reportStatusInfo(report);
  const detailRows = formatReportDetails(report.kind, report.details);
  const active = report.status === "active";
  const isAdmin = !!report.viewer_is_admin;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Operazione non riuscita");
    } finally {
      setBusy(false);
    }
  };

  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`/api/v2/reports/${encodeURIComponent(report.id)}${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(data.error ?? "Operazione non riuscita");
  };

  const share = () =>
    run(async () => {
      const where =
        report.lat != null && report.lng != null
          ? `https://www.openstreetmap.org/?mlat=${report.lat}&mlon=${report.lng}#map=16/${report.lat}/${report.lng}`
          : "";
      const text = `${report.kind_label}${report.description ? `: ${report.description}` : ""}${where ? `\n${where}` : ""}`;
      if (navigator.share) {
        await navigator.share({ title: `Segnalazione: ${report.kind_label}`, text }).catch((e: unknown) => {
          if (!(e instanceof DOMException && e.name === "AbortError")) throw e;
        });
      } else {
        await navigator.clipboard.writeText(text);
        setNote("Copiato negli appunti");
      }
    });

  const stat = [
    report.verified ? "Verificata dalla community" : `${report.confirmation_count} conferme`,
    st.lastConfirmLabel,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className={SHEET}>
      <div className={PANEL} role="dialog" aria-modal="true" aria-label={report.kind_label}>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">
            <span aria-hidden>{REPORT_KIND_EMOJI[report.kind]} </span>
            {report.kind_label}
          </h2>
          <button type="button" onClick={onClose} className={BTN_CLOSE}>
            Chiudi
          </button>
        </div>

        <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px]">
          <span className={`rounded-full px-2.5 py-1 font-semibold ${STATUS_STYLE[st.key]}`}>{st.label}</span>
          {st.expiresLabel ? <span className="text-[color:var(--hmr-muted)]">{st.expiresLabel}</span> : null}
          <span className="text-[color:var(--hmr-muted)]">di @{report.author}</span>
          <V2CertBadge username={report.author} />
        </div>
        <V2CertAuthorNote username={report.author} />

        {detailRows.length ? (
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-xl bg-[color:var(--hmr-elev)] p-3 text-sm">
            {detailRows.map((r) => (
              <div key={r.label}>
                <dt className="text-[11px] text-[color:var(--hmr-muted)]">{r.label}</dt>
                <dd className="font-medium">{r.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        {editing ? (
          <div className="mt-3">
            <DetailsFields kind={report.kind} value={editDetails} onChange={setEditDetails} />
            <textarea
              value={editDesc}
              maxLength={REPORT_DESCRIPTION_MAX}
              onChange={(e) => setEditDesc(e.target.value)}
              aria-label="Descrizione"
              rows={3}
              className={`${FIELD} mt-3`}
            />
            <p className="mt-0.5 text-right text-[11px] text-[color:var(--hmr-muted)]">
              {editDesc.length}/{REPORT_DESCRIPTION_MAX}
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" disabled={busy} onClick={() => setEditing(false)} className={BTN_SECONDARY}>
                Annulla
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api("PATCH", "", { description: editDesc, details: editDetails });
                    setEditing(false);
                    onChanged?.();
                    onClose();
                  })
                }
                className={BTN_PRIMARY}
              >
                Salva
              </button>
            </div>
          </div>
        ) : report.description ? (
          <p className="mt-3 text-sm">{report.description}</p>
        ) : null}

        {report.photo_url ? (
          <a href={report.photo_url} target="_blank" rel="noreferrer" className="mt-3 block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={report.photo_url}
              alt={`Foto della segnalazione: ${report.kind_label}`}
              className="max-h-56 w-full rounded-xl object-cover"
              loading="lazy"
            />
          </a>
        ) : null}

        <p className="mt-3 text-[13px] text-[color:var(--hmr-muted)]">{stat}</p>
        {active && (report.resolve_votes ?? 0) > 0 ? (
          <p className="text-[13px] text-[color:var(--hmr-muted)]">
            {report.resolve_votes} {report.resolve_votes === 1 ? "persona dice" : "persone dicono"} che non c&apos;è più
          </p>
        ) : null}

        {active && !editing ? (
          <div className="mt-3 grid grid-cols-2 gap-2">
            {!isSelf ? (
              <button
                type="button"
                disabled={busy || report.viewer_confirmed || report.viewer_resolve_voted}
                onClick={() => void run(() => onConfirm(report.id))}
                className={BTN_PRIMARY}
              >
                {report.viewer_confirmed ? "Hai confermato" : "Ancora presente"}
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy || (!isSelf && (report.viewer_resolve_voted || report.viewer_confirmed))}
              onClick={() => void run(() => onResolve(report.id))}
              className={`${BTN_SECONDARY} ${isSelf ? "col-span-2" : ""}`}
            >
              {report.viewer_resolve_voted ? "Hai votato: non c'è più" : isSelf ? "Segna come risolta" : "Non c'è più"}
            </button>
          </div>
        ) : null}

        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" disabled={busy} onClick={() => void share()} className={BTN_SECONDARY}>
            Condividi
          </button>
          {isSelf && active && !editing ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEditDesc(report.description);
                setEditDetails(report.details ?? {});
                setEditing(true);
              }}
              className={BTN_SECONDARY}
            >
              Modifica
            </button>
          ) : null}
          {isSelf ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!confirmDelete) {
                  setConfirmDelete(true);
                  return;
                }
                void run(async () => {
                  await api("DELETE", "");
                  onChanged?.();
                  onClose();
                });
              }}
              className={`${BTN_SECONDARY} text-[color:var(--hmr-danger)]`}
            >
              {confirmDelete ? "Tocca di nuovo per eliminare" : "Elimina"}
            </button>
          ) : null}
          {isAdmin && !isSelf ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api("POST", "/hide");
                  onChanged?.();
                  onClose();
                })
              }
              className={`${BTN_SECONDARY} text-[color:var(--hmr-danger)]`}
            >
              Nascondi (admin)
            </button>
          ) : null}
        </div>
        {note ? <p className="mt-2 text-[13px] text-[color:var(--hmr-muted)]">{note}</p> : null}
        {err ? (
          <p role="alert" className="mt-2 text-[13px] text-[color:var(--hmr-danger)]">
            {err}
          </p>
        ) : null}
      </div>
    </div>
  );
}
