"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import { fetchJson } from "@/lib/fetch-json";
import { buildIcs, icsFileName, type GroupRole } from "@/lib/groups-pure";
import type { OutingDto } from "@/lib/outings-types";
import type { RsvpStatus } from "@/lib/social-moderation-labels";

type Entry = { username: string; status: RsvpStatus };

const OPTIONS: { id: RsvpStatus; label: string }[] = [
  { id: "yes", label: "Partecipo" },
  { id: "maybe", label: "Forse" },
  { id: "no", label: "Non vengo" },
];

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function dateLabel(d: string | null, time: string | null): string {
  if (!d) return "Data da definire";
  const dt = new Date(`${d}T12:00:00`);
  const base = Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" });
  return time ? `${base} · ${time}` : base;
}

/** Uscite future del gruppo (in programma, da oggi in poi; senza data in coda). */
export function upcomingOutings(outings: OutingDto[], today = todayIso()): OutingDto[] {
  return outings
    .filter((o) => o.status === "planned" && (!o.outing_date || o.outing_date >= today))
    .sort((a, b) => (a.outing_date ?? "9999").localeCompare(b.outing_date ?? "9999") || (a.start_time ?? "").localeCompare(b.start_time ?? ""));
}

function downloadIcs(o: OutingDto, meeting: string | undefined, groupName: string) {
  if (!o.outing_date) return;
  const ics = buildIcs(
    [
      {
        uid: o.id,
        title: o.title,
        date: o.outing_date,
        time: o.start_time,
        location: meeting || null,
        description: [groupName ? `Gruppo: ${groupName}` : "", o.route_name ? `Traccia: ${o.route_name}` : "", `${window.location.origin}/v2/gite/${o.id}`].filter(Boolean).join("\n"),
      },
    ],
    Date.now(),
    groupName || "Uscite del gruppo",
  );
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = icsFileName(o.title);
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Props = {
  groupId: string;
  username: string;
  outings: OutingDto[];
  groupName?: string;
  myRole?: GroupRole | null;
  /** Mostra solo le prime N uscite (versione compatta in cima al gruppo). */
  limit?: number;
  onShowAll?: () => void;
};

/** Prossime uscite del gruppo: data/ora, ritrovo, risposta "partecipo / forse / non vengo", conteggi e calendario. */
export default function V2GroupRsvp({ groupId, username, outings, groupName = "", myRole = null, limit, onShowAll }: Props) {
  const all = upcomingOutings(outings);
  const planned = limit ? all.slice(0, limit) : all;
  const [rsvp, setRsvp] = useState<Record<string, Entry[]>>({});
  const [meeting, setMeeting] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const base = `/api/v2/groups/${encodeURIComponent(groupId)}`;

  const load = useCallback(async () => {
    try {
      const [r, m] = await Promise.all([
        fetchJson<{ rsvp: Record<string, Entry[]> }>(`${base}/rsvp`),
        fetchJson<{ meeting: Record<string, string> }>(`${base}/meta`),
      ]);
      setRsvp(r.rsvp);
      setMeeting(m.meeting);
    } catch {
      /* resta vuoto */
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  const answer = async (outingId: string, status: RsvpStatus) => {
    const mine = rsvp[outingId]?.find((e) => e.username === username)?.status;
    const next: RsvpStatus | null = mine === status ? null : status;
    const prev = rsvp;
    setRsvp((r) => ({
      ...r,
      [outingId]: [...(r[outingId] ?? []).filter((e) => e.username !== username), ...(next ? [{ username, status: next }] : [])],
    }));
    setErr(null);
    try {
      await fetchJson(`${base}/rsvp`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outing_id: outingId, status: next }) });
    } catch (e) {
      setRsvp(prev);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveMeeting = async (outingId: string) => {
    setErr(null);
    try {
      await fetchJson(`${base}/meta`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ outing_id: outingId, meeting_point: draft }) });
      setMeeting((m) => ({ ...m, [outingId]: draft.trim() }));
      setEditing(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  if (!planned.length) return null;
  return (
    <section className="mb-4" aria-label="Prossime uscite">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="ui-eyebrow">Prossime uscite</h3>
        {limit && all.length > planned.length && onShowAll ? (
          <button type="button" onClick={onShowAll} className="min-h-[44px] px-1 text-[12px] text-[color:var(--hmr-accent)]">
            Vedi tutte ({all.length})
          </button>
        ) : null}
      </div>
      <ul className="space-y-2">
        {planned.map((o) => {
          const list = rsvp[o.id] ?? [];
          const mine = list.find((e) => e.username === username)?.status;
          const by = (s: RsvpStatus) => list.filter((e) => e.status === s);
          const mp = meeting[o.id];
          const canEdit = o.owner === username || myRole === "owner" || myRole === "admin";
          return (
            <li key={o.id} className="ui-card p-3">
              <Link href={`/v2/gite/${o.id}`} className="block break-words text-[14px] font-semibold leading-snug hover:underline active:underline">
                {o.title}
              </Link>
              <p className="flex items-center gap-1.5 text-[12px] text-[color:var(--hmr-muted)]">
                <Icon name="clock" size={13} />
                {dateLabel(o.outing_date, o.start_time)}
              </p>
              {editing === o.id ? (
                <div className="mt-1.5 flex flex-wrap gap-2">
                  <input
                    value={draft}
                    maxLength={160}
                    autoFocus
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveMeeting(o.id);
                      if (e.key === "Escape") setEditing(null);
                    }}
                    placeholder="Ritrovo (es. parcheggio funivia)"
                    aria-label="Punto di ritrovo"
                    className="min-h-[44px] min-w-0 basis-full rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 text-base"
                    enterKeyHint="done"
                    autoComplete="off"
                  />
                  <button type="button" onClick={() => void saveMeeting(o.id)} className="ui-btn ui-btn-primary ui-btn-sm min-h-[44px] flex-1">
                    Salva
                  </button>
                  <button type="button" onClick={() => setEditing(null)} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px] flex-1">
                    Annulla
                  </button>
                </div>
              ) : (
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px]">
                  <Icon name="pin" size={13} className="text-[color:var(--hmr-muted)]" />
                  {mp ? <span>Ritrovo: {mp}</span> : <span className="text-[color:var(--hmr-muted)]">Ritrovo da definire</span>}
                  {canEdit ? (
                    <button
                      type="button"
                      onClick={() => {
                        setDraft(mp ?? "");
                        setEditing(o.id);
                      }}
                      className="min-h-[44px] px-1 text-[color:var(--hmr-accent)]"
                    >
                      {mp ? "Modifica" : "Imposta"}
                    </button>
                  ) : null}
                </p>
              )}
              <div className="mt-1 grid grid-cols-3 gap-1.5" role="group" aria-label="La tua risposta">
                {OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={mine === opt.id}
                    onClick={() => void answer(o.id, opt.id)}
                    className={`ui-btn ui-btn-sm min-h-[44px] ${mine === opt.id ? "ui-btn-primary" : ""}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[12px] text-[color:var(--hmr-muted)]">
                {list.length === 0 ? (
                  "Nessuna risposta ancora."
                ) : (
                  <>
                    <strong className="text-[color:var(--hmr-text)]">{by("yes").length}</strong> partecipano
                    {by("maybe").length ? `, ${by("maybe").length} forse` : ""}
                    {by("no").length ? `, ${by("no").length} no` : ""}
                  </>
                )}
              </p>
              {by("yes").length || by("maybe").length ? (
                <p className="mt-0.5 flex flex-wrap text-[12px]">
                  {by("yes").map((e) => (
                    <Link key={e.username} href={`/v2/u/${encodeURIComponent(e.username)}`} className="mr-2 inline-flex min-h-[44px] items-center font-medium hover:underline active:underline">
                      @{e.username}
                    </Link>
                  ))}
                  {by("maybe").map((e) => (
                    <Link key={e.username} href={`/v2/u/${encodeURIComponent(e.username)}`} className="mr-2 inline-flex min-h-[44px] items-center text-[color:var(--hmr-muted)] hover:underline active:underline">
                      @{e.username}?
                    </Link>
                  ))}
                </p>
              ) : null}
              {o.outing_date ? (
                <button type="button" onClick={() => downloadIcs(o, mp, groupName)} className="ui-btn ui-btn-sm ui-btn-ghost mt-1 min-h-[44px]">
                  <Icon name="download" size={15} /> Aggiungi al calendario
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {err ? <p role="alert" className="mt-1 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
    </section>
  );
}
