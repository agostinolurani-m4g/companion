"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import V2CertBadge from "@/components/v2/V2CertBadge";
import { fetchJson } from "@/lib/fetch-json";
import { CERT_KINDS, CERT_KIND_LABELS, formatDateIt, type CertKind } from "@/lib/certifications";

type Pro = {
  username: string;
  display_name: string;
  certs: { id: string; kind: CertKind; title_label: string; issuer: string; region: string; reviewed_at: number | null; valid_until: string | null }[];
};

/** Directory dei professionisti con titolo verificato. */
export default function V2Professionals() {
  const [kind, setKind] = useState("");
  const [region, setRegion] = useState("");
  const [data, setData] = useState<{ professionals: Pro[]; regions: string[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    const q = new URLSearchParams();
    if (kind) q.set("kind", kind);
    if (region) q.set("region", region);
    fetchJson<{ professionals: Pro[]; regions: string[] }>(`/api/v2/certifications/directory?${q}`)
      .then((d) => {
        if (!off) {
          setData(d);
          setErr(null);
        }
      })
      .catch((e) => {
        if (!off) setErr(e instanceof Error ? e.message : String(e));
      });
    return () => {
      off = true;
    };
  }, [kind, region]);

  const sel = "min-h-[44px] w-full rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)] px-3 text-[16px]";
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4">
      <h1 className="break-words text-xl font-semibold">Professionisti verificati</h1>
      <p className="text-[12.5px] text-[color:var(--hmr-muted)]">Amaro Explore verifica il titolo dichiarato, non la qualit&agrave; del servizio: accordati direttamente con il professionista.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} className={sel} aria-label="Tipo di titolo">
          <option value="">Tutti i titoli</option>
          {CERT_KINDS.map((k) => (
            <option key={k} value={k}>
              {CERT_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <select value={region} onChange={(e) => setRegion(e.target.value)} className={sel} aria-label="Regione">
          <option value="">Tutte le regioni</option>
          {(data?.regions ?? []).map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>
      {err ? <p role="alert" className="text-[13px] text-[color:var(--hmr-danger)]">{err}</p> : null}
      {data && !data.professionals.length ? <p className="ui-card p-4 text-[13px] text-[color:var(--hmr-muted)]">Nessun professionista verificato con questi filtri.</p> : null}
      <ul className="space-y-2">
        {(data?.professionals ?? []).map((p) => (
          <li key={p.username}>
            <Link href={`/v2/u/${encodeURIComponent(p.username)}`} className="ui-card block min-h-[44px] space-y-1 p-3.5 text-[13px] active:border-[color:var(--hmr-faint)]">
              <span className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
                {p.display_name}
                <V2CertBadge username={p.username} />
              </span>
              {p.certs.map((c) => (
                <span key={c.id} className="block break-words text-[12.5px] text-[color:var(--hmr-muted)]">
                  {c.title_label} · {c.issuer} ({c.region})
                  {c.reviewed_at ? ` · verificato il ${formatDateIt(c.reviewed_at)}` : ""}
                  {c.valid_until ? ` · scade il ${formatDateIt(c.valid_until)}` : ""}
                </span>
              ))}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
