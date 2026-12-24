"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import {
  CAI_TITLES,
  CERT_ISSUER_HINT,
  CERT_KINDS,
  CERT_KIND_LABELS,
  CERT_STATUS_LABELS,
  MAX_DOC_BYTES,
  SKI_DISCIPLINES,
  effectiveStatus,
  formatDateIt,
  validateDocBytes,
  type CertKind,
} from "@/lib/certifications";

type Own = {
  id: string;
  kind: CertKind;
  title_label: string;
  issuer: string;
  region: string;
  valid_until: string | null;
  status: string;
  review_note: string | null;
  reviewed_at: number | null;
  created_at: number;
};

const fieldCls =
  "min-h-[44px] w-full rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)] px-3 text-[16px]";

/** Richiesta di verifica del titolo (guide, istruttori, maestri di sci...). */
export default function V2CertificationRequest() {
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState<Own[] | null>(null);
  const [kind, setKind] = useState<CertKind>("guida_alpina");
  const [caiTitle, setCaiTitle] = useState<string>("AE");
  const [discipline, setDiscipline] = useState<string>("alpino");
  const [custom, setCustom] = useState("");
  const [issuer, setIssuer] = useState("");
  const [region, setRegion] = useState("");
  const [license, setLicense] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await fetchJson<{ certifications: Own[] }>("/api/v2/certifications");
      setOwn(d.certifications);
    } catch {
      setOwn([]);
    }
  }, []);

  useEffect(() => {
    if (open && own == null) void load();
  }, [open, own, load]);

  const onFile = async (f: File | null) => {
    setMsg(null);
    if (!f) return setFile(null);
    if (f.size > MAX_DOC_BYTES) {
      setFile(null);
      return setMsg({ ok: false, text: "File troppo grande (max 8 MB)" });
    }
    const head = new Uint8Array(await f.slice(0, 16).arrayBuffer());
    // controllo preliminare sul tipo reale (il server lo ripete)
    const v = validateDocBytes(head);
    if (!v.ok) {
      setFile(null);
      return setMsg({ ok: false, text: v.error });
    }
    setFile(f);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return setMsg({ ok: false, text: "Allega la foto o il PDF del tesserino" });
    setBusy(true);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.set("kind", kind);
      if (kind === "istruttore_cai") fd.set("cai_title", caiTitle);
      if (kind === "maestro_sci") fd.set("discipline", discipline);
      if (kind === "altro") fd.set("title_label", custom);
      fd.set("issuer", issuer);
      fd.set("region", region);
      fd.set("license_number", license);
      if (validUntil) fd.set("valid_until", validUntil);
      fd.set("document", file);
      await fetchJson("/api/v2/certifications", { method: "POST", body: fd });
      setMsg({ ok: true, text: "Richiesta inviata: un amministratore verifichera' il titolo." });
      setIssuer("");
      setRegion("");
      setLicense("");
      setValidUntil("");
      setCustom("");
      setFile(null);
      await load();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="ui-card space-y-3 p-4" aria-label="Verifica del titolo">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left text-[14px] font-semibold">
        <span className="min-w-0">Sei una guida o un istruttore? Fai verificare il tuo titolo</span>
        <span aria-hidden className="shrink-0">{open ? "−" : "+"}</span>
      </button>
      {open ? (
        <div className="space-y-3">
          <p className="text-[12.5px] text-[color:var(--hmr-muted)]">
            Un amministratore controlla il numero d&apos;iscrizione con il collegio o la sezione. Dopo la verifica comparira&apos; un badge accanto al tuo nome. Il numero di albo non e&apos; mai pubblico.
          </p>
          {own?.length ? (
            <ul className="space-y-1.5 text-[13px]">
              {own.map((c) => {
                const st = effectiveStatus({ status: c.status, valid_until: c.valid_until });
                return (
                  <li key={c.id} className="rounded-lg bg-[color:var(--hmr-elev)] p-2.5">
                    <strong>{c.title_label}</strong> · {c.issuer} ({c.region}) · <span>{CERT_STATUS_LABELS[st]}</span>
                    {c.valid_until ? <span className="text-[color:var(--hmr-muted)]"> · scade il {formatDateIt(c.valid_until)}</span> : null}
                    {c.review_note ? <span className="block text-[12px] text-[color:var(--hmr-muted)]">Nota: {c.review_note}</span> : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          <form onSubmit={submit} className="space-y-2.5">
            <label className="block text-[13px]">
              Tipo di titolo
              <select value={kind} onChange={(e) => setKind(e.target.value as CertKind)} className={fieldCls}>
                {CERT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {CERT_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            {kind === "istruttore_cai" ? (
              <label className="block text-[13px]">
                Sigla del titolo
                <select value={caiTitle} onChange={(e) => setCaiTitle(e.target.value)} className={fieldCls}>
                  {CAI_TITLES.map((t) => (
                    <option key={t} value={t}>
                      {t === "altro" ? "Altro" : t}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {kind === "maestro_sci" ? (
              <label className="block text-[13px]">
                Disciplina
                <select value={discipline} onChange={(e) => setDiscipline(e.target.value)} className={fieldCls}>
                  {SKI_DISCIPLINES.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {kind === "altro" ? (
              <label className="block text-[13px]">
                Quale titolo?
                <input value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={60} required autoComplete="off" enterKeyHint="next" className={fieldCls} />
              </label>
            ) : null}
            <label className="block text-[13px]">
              Ente / collegio / sezione
              <input value={issuer} onChange={(e) => setIssuer(e.target.value)} maxLength={100} required autoComplete="organization" enterKeyHint="next" placeholder={CERT_ISSUER_HINT[kind]} className={fieldCls} />
            </label>
            <label className="block text-[13px]">
              Regione
              <input value={region} onChange={(e) => setRegion(e.target.value)} maxLength={60} required autoComplete="address-level1" enterKeyHint="next" className={fieldCls} />
            </label>
            <label className="block text-[13px]">
              Numero di iscrizione all&apos;albo
              <input value={license} onChange={(e) => setLicense(e.target.value)} maxLength={40} required autoComplete="off" autoCapitalize="characters" enterKeyHint="next" className={fieldCls} />
            </label>
            <label className="block text-[13px]">
              Scadenza (se indicata)
              <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className={fieldCls} />
            </label>
            <label className="block text-[13px]">
              Foto o PDF del tesserino (max 8 MB)
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(e) => void onFile(e.target.files?.[0] ?? null)}
                className="block min-h-[44px] w-full py-2 text-[14px]"
              />
            </label>
            <p className="text-[12px] text-[color:var(--hmr-muted)]">Il documento lo vede solo l&apos;amministratore per la verifica e viene cancellato dopo la decisione.</p>
            {msg ? <p role={msg.ok ? "status" : "alert"} className={`text-[13px] ${msg.ok ? "text-[color:var(--hmr-accent)]" : "text-[color:var(--hmr-danger)]"}`}>{msg.text}</p> : null}
            <button type="submit" disabled={busy} className="ui-btn ui-btn-primary min-h-[44px] w-full">
              {busy ? "Invio…" : "Invia per la verifica"}
            </button>
          </form>
        </div>
      ) : null}
    </section>
  );
}
