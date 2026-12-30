"use client";

import { useEffect, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { certIconName, formatDateIt, primaryBadge, verifiedTooltip, type CertBadgeInfo, type PublicCert } from "@/lib/certifications";

/**
 * Loader a lotti: raccoglie gli username richiesti nello stesso tick e fa UNA fetch
 * a /api/v2/certifications/badges?u=a,b,c (max 100). Cache in memoria per sessione.
 */
const cache = new Map<string, CertBadgeInfo[]>();
const waiters = new Map<string, Set<(b: CertBadgeInfo[]) => void>>();
let queue = new Set<string>();
let scheduled = false;

async function flush() {
  scheduled = false;
  const names = [...queue];
  queue = new Set();
  for (let i = 0; i < names.length; i += 100) {
    const chunk = names.slice(i, i + 100);
    let badges: Record<string, CertBadgeInfo[]> = {};
    try {
      const res = await fetch(`/api/v2/certifications/badges?u=${encodeURIComponent(chunk.join(","))}`);
      if (res.ok) badges = ((await res.json()) as { badges?: Record<string, CertBadgeInfo[]> }).badges ?? {};
    } catch {
      /* nessun badge se la rete fallisce */
    }
    for (const n of chunk) {
      const list = badges[n] ?? [];
      cache.set(n, list);
      waiters.get(n)?.forEach((cb) => cb(list));
      waiters.delete(n);
    }
  }
}

function request(username: string, cb: (b: CertBadgeInfo[]) => void) {
  const hit = cache.get(username);
  if (hit) {
    cb(hit);
    return () => {};
  }
  let set = waiters.get(username);
  if (!set) waiters.set(username, (set = new Set()));
  set.add(cb);
  queue.add(username);
  if (!scheduled) {
    scheduled = true;
    setTimeout(() => void flush(), 0);
  }
  return () => {
    set.delete(cb);
  };
}

function useCertBadges(username: string): CertBadgeInfo[] {
  const u = username.trim().toLowerCase();
  const [list, setList] = useState<CertBadgeInfo[]>(() => cache.get(u) ?? []);
  useEffect(() => {
    if (!u) return;
    return request(u, setList);
  }, [u]);
  return list;
}

/** Nella scheda segnalazione: solo un'etichetta, non cambia la logica di conferma. */
export function V2CertAuthorNote({ username }: { username: string }) {
  const main = primaryBadge(useCertBadges(username));
  if (!main) return null;
  return <p className="mt-1 text-[12px] text-[color:var(--hmr-muted)]">Segnalazione di {main.title_label} verificato</p>;
}

/** Sezione "Titoli verificati" del profilo pubblico (senza numero di albo). */
export function V2VerifiedTitles({ username }: { username: string }) {
  const [certs, setCerts] = useState<PublicCert[]>([]);
  useEffect(() => {
    let off = false;
    fetch(`/api/v2/certifications/user/${encodeURIComponent(username)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { certifications?: PublicCert[] } | null) => {
        if (!off) setCerts(d?.certifications ?? []);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [username]);
  if (!certs.length) return null;
  return (
    <div className="mb-6">
      <h2 className="text-sm font-medium">Titoli verificati</h2>
      <ul className="mt-3 grid gap-2">
        {certs.map((c) => (
          <li key={c.id} className="ui-card p-3.5 text-[13px]">
            <strong>{c.title_label}</strong>
            <span className="block text-[12.5px] text-[color:var(--hmr-muted)]">
              {c.issuer} · {c.region}
              {c.reviewed_at ? ` · verificato il ${formatDateIt(c.reviewed_at)}` : ""}
              {c.valid_until ? ` · scade il ${formatDateIt(c.valid_until)}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[12px] text-[color:var(--hmr-muted)]">Amaro Explore verifica il titolo dichiarato, non la qualit&agrave; del servizio.</p>
    </div>
  );
}

export default function V2CertBadge({ username, size = "sm" }: { username: string; size?: "sm" | "md" }) {
  const list = useCertBadges(username);
  const main = primaryBadge(list);
  if (!main) return null;
  const tip = list.map((b) => verifiedTooltip(b.title_label, b.reviewed_at, b.valid_until)).join("\n");
  const extra = list.length > 1 ? ` +${list.length - 1}` : "";
  const text = size === "md" ? "text-[12px]" : "text-[11px]";
  return (
    <span
      title={tip}
      aria-label={tip}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-[color:var(--hmr-accent)] bg-[color:var(--hmr-elev)] px-1.5 py-0.5 align-middle font-medium leading-none text-[color:var(--hmr-accent)] ${text}`}
    >
      <Icon name={certIconName(main.kind)} size={size === "md" ? 14 : 12} />
      {main.short}
      {extra}
    </span>
  );
}
