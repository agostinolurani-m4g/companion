"use client";

import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { fetchJson } from "@/lib/fetch-json";
import { INVITE_DEFAULT_DAYS } from "@/lib/groups-pure";

type Link = { id: string; created_by: string; created_at: number; expires_at: number };

function expiresLabel(t: number): string {
  const days = Math.ceil((t - Date.now()) / 86_400_000);
  return days <= 1 ? "scade oggi o domani" : `scade tra ${days} giorni`;
}

/** Link d'invito del gruppo (owner/admin): crea, copia/condividi, revoca. Il link completo si vede solo alla creazione. */
export default function V2GroupInviteLinks({ groupId }: { groupId: string }) {
  const base = `/api/v2/groups/${encodeURIComponent(groupId)}/links`;
  const [links, setLinks] = useState<Link[] | null>(null);
  const [fresh, setFresh] = useState<{ url: string } | null>(null);
  const [days, setDays] = useState(INVITE_DEFAULT_DAYS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await fetchJson<{ links: Link[] }>(base);
      setLinks(d.links);
    } catch {
      setLinks([]);
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const d = await fetchJson<{ path: string }>(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ days }) });
      setFresh({ url: `${window.location.origin}${d.path}` });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setMsg("Link copiato negli appunti.");
    } catch {
      setMsg("Copia non riuscita: seleziona il link e copialo a mano.");
    }
  };

  const share = async (url: string) => {
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Entra nel mio gruppo", url });
        return;
      } catch {
        /* annullato dall'utente */
        return;
      }
    }
    await copy(url);
  };

  const revoke = async (id: string) => {
    setErr(null);
    setMsg(null);
    try {
      await fetchJson(`${base}?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      setLinks((l) => l?.filter((x) => x.id !== id) ?? l);
      setFresh(null);
      setMsg("Link revocato: non funziona più.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="mb-4" aria-label="Link d'invito">
      <h3 className="ui-eyebrow mb-2">Link d&apos;invito</h3>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[12.5px]">
          Validità
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-2 text-base"
          >
            <option value={1}>1 giorno</option>
            <option value={7}>7 giorni</option>
            <option value={30}>30 giorni</option>
          </select>
        </label>
        <button type="button" disabled={busy} onClick={() => void create()} className="ui-btn ui-btn-primary min-h-[44px]">
          <Icon name="plus" size={16} /> {busy ? "Creo…" : "Crea link"}
        </button>
      </div>

      {fresh ? (
        <div className="ui-card mt-2 p-3">
          <p className="text-[12px] text-[color:var(--hmr-muted)]">Nuovo link: copialo ora, non verrà più mostrato per intero.</p>
          <input readOnly value={fresh.url} aria-label="Link d'invito" onFocus={(e) => e.currentTarget.select()} className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 text-base" />
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => void copy(fresh.url)} className="ui-btn ui-btn-sm min-h-[44px] flex-1">
              Copia link
            </button>
            <button type="button" onClick={() => void share(fresh.url)} className="ui-btn ui-btn-sm ui-btn-primary min-h-[44px] flex-1">
              Condividi
            </button>
          </div>
        </div>
      ) : null}

      {links?.length ? (
        <ul className="mt-2 space-y-1.5">
          {links.map((l) => (
            <li key={l.id} className="ui-card flex min-h-[44px] items-center gap-2 px-3 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1 truncate">
                Link di @{l.created_by} <span className="text-[11.5px] text-[color:var(--hmr-muted)]">· {expiresLabel(l.expires_at)}</span>
              </span>
              <button type="button" onClick={() => void revoke(l.id)} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px] text-[color:var(--hmr-danger)]">
                Revoca
              </button>
            </li>
          ))}
        </ul>
      ) : links ? (
        <p className="mt-2 text-[12px] text-[color:var(--hmr-muted)]">Nessun link attivo.</p>
      ) : null}
      {msg ? <p role="status" className="mt-1 text-[12px] text-[color:var(--hmr-muted)]">{msg}</p> : null}
      {err ? <p role="alert" className="mt-1 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
    </section>
  );
}
