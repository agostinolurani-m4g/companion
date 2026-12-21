"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import type { GroupType } from "@/lib/db";
import { fetchJson } from "@/lib/fetch-json";
import { JOIN_MODE_LABELS, unreadBadge, type GroupJoinMode, type GroupVisibility } from "@/lib/groups-pure";

type Props = {
  username: string;
  isAdmin?: boolean;
};

type GroupSummary = {
  id: string;
  name: string;
  type: GroupType;
  type_label: string;
  description: string;
  member_count: number;
  last_message: { from_user: string; body: string; created_at: number } | null;
  updated_at: number;
  unread?: number;
  muted?: boolean;
  visibility?: GroupVisibility;
};

type DiscoverGroup = {
  id: string;
  name: string;
  type: GroupType;
  type_label: string;
  description: string;
  join_mode: GroupJoinMode;
  member_count: number;
  my_status: "member" | "requested" | "none";
};

type FollowingProfile = {
  username: string;
  display_name: string;
};

const GROUP_TYPES: { value: GroupType; label: string }[] = [
  { value: "friends", label: "Amici" },
  { value: "club", label: "Club / CAI" },
  { value: "trip", label: "Gita" },
  { value: "custom", label: "Altro" },
];

function groupInitial(name: string): string {
  return name.charAt(0).toUpperCase();
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "short" });
}

const INPUT = "min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 text-base";

export default function V2Groups({ username: _username, isAdmin: _isAdmin = false }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteUser = searchParams.get("invite")?.trim().toLowerCase() ?? "";

  const [view, setView] = useState<"mine" | "discover">("mine");
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [pendingInvites, setPendingInvites] = useState<
    Array<{ group_id: string; group_name: string; invited_by: string }>
  >([]);
  const [following, setFollowing] = useState<FollowingProfile[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(!!inviteUser);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "",
    type: "friends" as GroupType,
    description: "",
    members: inviteUser ? [inviteUser] : ([] as string[]),
    memberInput: "",
    visibility: "private" as GroupVisibility,
    join_mode: "request" as GroupJoinMode,
  });

  // scoperta
  const [q, setQ] = useState("");
  const [typeFilter, setTypeFilter] = useState<GroupType | "">("");
  const [found, setFound] = useState<DiscoverGroup[] | null>(null);
  const [discErr, setDiscErr] = useState<string | null>(null);
  const [joinBusy, setJoinBusy] = useState<string | null>(null);
  const [joinMsg, setJoinMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const [gRes, fRes, iRes] = await Promise.all([
        fetch("/api/v2/groups"),
        fetch("/api/v2/follow"),
        fetch("/api/v2/groups/invites"),
      ]);
      const gData = (await gRes.json()) as { error?: string; groups?: GroupSummary[] };
      const fData = (await fRes.json()) as { error?: string; following?: FollowingProfile[] };
      const iData = (await iRes.json()) as {
        invites?: Array<{ group_id: string; group_name: string; invited_by: string }>;
      };
      if (!gRes.ok) throw new Error(gData.error ?? "Caricamento gruppi fallito");
      setGroups(gData.groups ?? []);
      if (fRes.ok) setFollowing(fData.following ?? []);
      if (iRes.ok) setPendingInvites(iData.invites ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const discover = useCallback(async (query: string, type: string) => {
    setDiscErr(null);
    try {
      const p = new URLSearchParams();
      if (query.trim()) p.set("q", query.trim());
      if (type) p.set("type", type);
      const d = await fetchJson<{ groups: DiscoverGroup[] }>(`/api/v2/groups/discover?${p.toString()}`);
      setFound(d.groups);
    } catch (e) {
      setFound([]);
      setDiscErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (view !== "discover") return;
    const t = window.setTimeout(() => void discover(q, typeFilter), q ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [view, q, typeFilter, discover]);

  const joinGroup = async (g: DiscoverGroup) => {
    setJoinBusy(g.id);
    setJoinMsg(null);
    setDiscErr(null);
    try {
      const d = await fetchJson<{ joined: boolean; requested: boolean }>(`/api/v2/groups/${encodeURIComponent(g.id)}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      if (d.joined) {
        router.push(`/v2/groups/${encodeURIComponent(g.id)}`);
        return;
      }
      setJoinMsg(`Richiesta inviata a "${g.name}": gli admin la vedranno e ti risponderanno.`);
      setFound((cur) => cur?.map((x) => (x.id === g.id ? { ...x, my_status: "requested" } : x)) ?? cur);
    } catch (e) {
      setDiscErr(e instanceof Error ? e.message : String(e));
    } finally {
      setJoinBusy(null);
    }
  };

  const [invBusy, setInvBusy] = useState<string | null>(null);
  const answerInvite = async (groupId: string, action: "accept" | "decline") => {
    setInvBusy(groupId);
    setErr(null);
    try {
      const res = await fetch("/api/v2/groups/invites", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ group_id: groupId, action }),
      });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Operazione fallita");
      await load();
      if (action === "accept") router.push(`/v2/groups/${encodeURIComponent(groupId)}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setInvBusy(null);
    }
  };

  const toggleMember = (u: string) => {
    setForm((f) => ({
      ...f,
      members: f.members.includes(u) ? f.members.filter((x) => x !== u) : [...f.members, u],
    }));
  };

  const addMemberInput = () => {
    const u = form.memberInput.trim().toLowerCase().replace(/^@/, "");
    if (!u || form.members.includes(u)) return;
    setForm((f) => ({ ...f, members: [...f.members, u], memberInput: "" }));
  };

  const createGroup = async () => {
    const name = form.name.trim();
    if (!name) {
      setErr("Inserisci un nome per il gruppo");
      return;
    }
    setCreating(true);
    setErr(null);
    try {
      const res = await fetch("/api/v2/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          type: form.type,
          description: form.description,
          members: form.members,
          visibility: form.visibility,
          join_mode: form.visibility === "public" ? form.join_mode : "invite",
        }),
      });
      const data = (await res.json()) as { error?: string; group?: { id: string } };
      if (!res.ok) throw new Error(data.error ?? "Creazione fallita");
      setShowCreate(false);
      setForm({ name: "", type: "friends", description: "", members: [], memberInput: "", visibility: "private", join_mode: "request" });
      router.push(`/v2/groups/${encodeURIComponent(data.group?.id ?? "")}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  };

  const totalUnread = groups.reduce((n, g) => n + (g.muted ? 0 : (g.unread ?? 0)), 0);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-3xl flex-1 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">Gruppi</h1>
            <p className="mt-1 text-sm text-[color:var(--hmr-muted)]">
              Cerchi di amici, sezioni CAI o gruppi per una gita.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setView("mine");
              setShowCreate((v) => !v);
            }}
            className="ui-btn ui-btn-primary min-h-[44px] shrink-0"
          >
            <Icon name="plus" size={16} /> Nuovo gruppo
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2" role="tablist" aria-label="Gruppi">
          <button type="button" role="tab" aria-selected={view === "mine"} onClick={() => setView("mine")} className={`ui-btn min-h-[44px] ${view === "mine" ? "ui-btn-primary" : ""}`}>
            I miei gruppi{totalUnread > 0 ? ` · ${unreadBadge(totalUnread)}` : ""}
          </button>
          <button type="button" role="tab" aria-selected={view === "discover"} onClick={() => setView("discover")} className={`ui-btn min-h-[44px] ${view === "discover" ? "ui-btn-primary" : ""}`}>
            <Icon name="search" size={16} /> Scopri gruppi
          </button>
        </div>

        {view === "mine" ? (
          <>
            {pendingInvites.length > 0 ? (
              <div className="mt-4 hmr-panel rounded-lg border border-[color:var(--hmr-warn)]/40 p-4">
                <h2 className="text-sm font-medium">Inviti in sospeso</h2>
                <ul className="mt-2 grid gap-2">
                  {pendingInvites.map((inv) => (
                    <li
                      key={inv.group_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[color:var(--hmr-border)]/60 px-3 py-2 text-[13px]"
                    >
                      <span>
                        <strong>{inv.group_name}</strong> · da @{inv.invited_by}
                      </span>
                      <span className="flex gap-2">
                        <button
                          type="button"
                          disabled={invBusy === inv.group_id}
                          onClick={() => void answerInvite(inv.group_id, "accept")}
                          className="min-h-[44px] rounded-lg bg-[color:var(--hmr-accent)] px-4 text-[color:var(--hmr-bg)] disabled:opacity-50"
                        >
                          Accetta
                        </button>
                        <button
                          type="button"
                          disabled={invBusy === inv.group_id}
                          onClick={() => void answerInvite(inv.group_id, "decline")}
                          className="min-h-[44px] rounded-lg border px-4 disabled:opacity-50"
                        >
                          Rifiuta
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {showCreate ? (
              <div className="mt-4 hmr-panel rounded-lg border border-[color:var(--hmr-border)]/80 p-4">
                <h2 className="text-sm font-medium">Crea un gruppo</h2>
                <div className="mt-3 grid gap-3">
                  <label className="grid gap-1 text-[12px]">
                    Nome
                    <input
                      value={form.name}
                      maxLength={80}
                      onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="es. Scialpinisti del bar"
                      autoComplete="off"
                      enterKeyHint="next"
                      className={INPUT}
                    />
                  </label>
                  <label className="grid gap-1 text-[12px]">
                    Tipo
                    <select
                      value={form.type}
                      onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as GroupType }))}
                      className={INPUT}
                    >
                      {GROUP_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grid gap-1 text-[12px]">
                    Descrizione (opzionale)
                    <textarea
                      value={form.description}
                      maxLength={500}
                      onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                      rows={2}
                      className="rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                    />
                  </label>

                  <div className="grid gap-1 text-[12px]">
                    <span>Visibilità</span>
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Visibilità del gruppo">
                      {(
                        [
                          { v: "private", label: "Privato", hint: "Solo su invito" },
                          { v: "public", label: "Pubblico", hint: "Compare in Scopri gruppi" },
                        ] as const
                      ).map((o) => (
                        <button
                          key={o.v}
                          type="button"
                          aria-pressed={form.visibility === o.v}
                          onClick={() => setForm((f) => ({ ...f, visibility: o.v }))}
                          className={`ui-btn min-h-[44px] flex-col !items-start text-left ${form.visibility === o.v ? "ui-btn-primary" : ""}`}
                        >
                          <span>{o.label}</span>
                          <span className="text-[11px] font-normal opacity-80">{o.hint}</span>
                        </button>
                      ))}
                    </div>
                    {form.visibility === "public" ? (
                      <label className="mt-1 grid gap-1">
                        Come si entra
                        <select
                          value={form.join_mode}
                          onChange={(e) => setForm((f) => ({ ...f, join_mode: e.target.value as GroupJoinMode }))}
                          className={INPUT}
                        >
                          {(Object.keys(JOIN_MODE_LABELS) as GroupJoinMode[]).map((k) => (
                            <option key={k} value={k}>
                              {JOIN_MODE_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>

                  {following.length > 0 ? (
                    <div className="grid gap-1 text-[12px]">
                      <span>Invita chi segui</span>
                      <div className="flex flex-wrap gap-2">
                        {following.map((p) => (
                          <button
                            key={p.username}
                            type="button"
                            aria-pressed={form.members.includes(p.username)}
                            onClick={() => toggleMember(p.username)}
                            className={`ui-chip min-h-[44px] ${form.members.includes(p.username) ? "ui-btn-primary" : ""}`}
                          >
                            {p.display_name || p.username}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="grid gap-1 text-[12px]">
                    <span>Aggiungi per username</span>
                    <div className="flex gap-2">
                      <input
                        value={form.memberInput}
                        onChange={(e) => setForm((f) => ({ ...f, memberInput: e.target.value }))}
                        placeholder="es. ale"
                        autoCapitalize="none"
                        autoCorrect="off"
                        autoComplete="off"
                        enterKeyHint="done"
                        className={`${INPUT} min-w-0 flex-1`}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            addMemberInput();
                          }
                        }}
                      />
                      <button type="button" onClick={addMemberInput} className="ui-btn min-h-[44px]">
                        Aggiungi
                      </button>
                    </div>
                    {form.members.length > 0 ? (
                      <p className="text-[color:var(--hmr-muted)]">
                        Membri: {form.members.map((m) => `@${m}`).join(", ")}
                      </p>
                    ) : null}
                  </div>

                  {err ? <p role="alert" className="text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
                  <div className="flex gap-2">
                    <button type="button" disabled={creating} onClick={() => void createGroup()} className="ui-btn ui-btn-primary min-h-[44px] flex-1 disabled:opacity-50">
                      {creating ? "Creo…" : "Crea gruppo"}
                    </button>
                    <button type="button" onClick={() => setShowCreate(false)} className="ui-btn min-h-[44px] flex-1">
                      Annulla
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {busy ? (
              <div className="mt-4 animate-pulse space-y-3" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="block h-[82px] rounded-lg bg-[color:var(--hmr-elev)]" />
                ))}
              </div>
            ) : groups.length === 0 ? (
              <div className="ui-card mt-4 p-5 text-center">
                <p className="text-[14px] font-semibold">Nessun gruppo ancora</p>
                <p className="mx-auto mt-1 max-w-xs text-[12.5px] text-[color:var(--hmr-muted)]">
                  Crea un gruppo per organizzare uscite e scambiarvi messaggi, oppure scopri quelli pubblici a cui puoi unirti.
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={() => setShowCreate(true)} className="ui-btn ui-btn-primary min-h-[44px]">
                    Crea un gruppo
                  </button>
                  <button type="button" onClick={() => setView("discover")} className="ui-btn min-h-[44px]">
                    Scopri gruppi
                  </button>
                </div>
              </div>
            ) : (
              <ul className="mt-4 grid gap-3">
                {groups.map((g) => {
                  const badge = g.muted ? "" : unreadBadge(g.unread ?? 0);
                  return (
                    <li key={g.id}>
                      <Link
                        href={`/v2/groups/${encodeURIComponent(g.id)}`}
                        className="hmr-panel flex min-h-[64px] items-center gap-3 rounded-lg border border-[color:var(--hmr-border)]/80 p-3 hover:border-[color:var(--hmr-accent)]/40 sm:p-4"
                      >
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[color:var(--hmr-accent)]/20 text-lg font-semibold text-[color:var(--hmr-accent)]">
                          {groupInitial(g.name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className={`min-w-0 truncate ${badge ? "font-semibold" : "font-medium"}`}>{g.name}</span>
                            <span className="shrink-0 rounded-full bg-[color:var(--hmr-faint)]/20 px-2 py-0.5 text-[11px] text-[color:var(--hmr-muted)]">
                              {g.type_label}
                            </span>
                            {g.visibility === "public" ? (
                              <span className="shrink-0 rounded-full bg-[color:var(--hmr-faint)]/20 px-2 py-0.5 text-[11px] text-[color:var(--hmr-muted)]">Pubblico</span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 truncate text-[12px] text-[color:var(--hmr-muted)]">
                            {g.last_message
                              ? `${g.last_message.from_user}: ${g.last_message.body}`
                              : `${g.member_count} membri · nessun messaggio`}
                          </p>
                        </div>
                        <span className="flex shrink-0 flex-col items-end gap-1 text-[11px] tabular-nums text-[color:var(--hmr-muted)]">
                          {formatTime(g.last_message?.created_at ?? g.updated_at)}
                          {badge ? (
                            <span aria-label={`${g.unread} messaggi non letti`} className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[color:var(--hmr-accent)] px-1.5 text-[11px] font-semibold text-[color:var(--hmr-bg)]">
                              {badge}
                            </span>
                          ) : g.muted ? (
                            <span title="Notifiche silenziate" aria-label="Notifiche silenziate" className="opacity-70">
                              <Icon name="bell" size={14} />
                            </span>
                          ) : null}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : (
          <section className="mt-4" aria-label="Scopri gruppi">
            <input
              type="search"
              value={q}
              maxLength={60}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cerca un gruppo per nome"
              aria-label="Cerca un gruppo per nome"
              className={`${INPUT} w-full`}
            />
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Filtra per tipo">
              <button type="button" aria-pressed={typeFilter === ""} onClick={() => setTypeFilter("")} className={`ui-chip min-h-[44px] ${typeFilter === "" ? "ui-btn-primary" : ""}`}>
                Tutti
              </button>
              {GROUP_TYPES.map((t) => (
                <button key={t.value} type="button" aria-pressed={typeFilter === t.value} onClick={() => setTypeFilter(t.value)} className={`ui-chip min-h-[44px] ${typeFilter === t.value ? "ui-btn-primary" : ""}`}>
                  {t.label}
                </button>
              ))}
            </div>

            {joinMsg ? <p role="status" className="mt-3 text-[12.5px] text-[color:var(--hmr-muted)]">{joinMsg}</p> : null}
            {discErr ? <p role="alert" className="mt-3 text-[12px] text-[color:var(--hmr-danger)]">{discErr}</p> : null}

            {found === null ? (
              <div className="mt-4 animate-pulse space-y-3" aria-hidden>
                {[0, 1, 2].map((i) => (
                  <span key={i} className="block h-[88px] rounded-lg bg-[color:var(--hmr-elev)]" />
                ))}
              </div>
            ) : found.length === 0 ? (
              <div className="ui-card mt-4 p-5 text-center">
                <p className="text-[14px] font-semibold">{q || typeFilter ? "Nessun gruppo trovato" : "Ancora nessun gruppo pubblico"}</p>
                <p className="mx-auto mt-1 max-w-xs text-[12.5px] text-[color:var(--hmr-muted)]">
                  {q || typeFilter ? "Prova con un altro nome o togli il filtro." : "Quando qualcuno renderà pubblico il suo gruppo lo troverai qui. Intanto puoi crearne uno."}
                </p>
                {!q && !typeFilter ? (
                  <button type="button" onClick={() => { setView("mine"); setShowCreate(true); }} className="ui-btn ui-btn-primary mt-3 min-h-[44px]">
                    Crea un gruppo
                  </button>
                ) : null}
              </div>
            ) : (
              <ul className="mt-4 grid gap-3">
                {found.map((g) => (
                  <li key={g.id} className="hmr-panel rounded-lg border border-[color:var(--hmr-border)]/80 p-3 sm:p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[color:var(--hmr-accent)]/20 text-lg font-semibold text-[color:var(--hmr-accent)]">
                        {groupInitial(g.name)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium">{g.name}</p>
                        <p className="text-[12px] text-[color:var(--hmr-muted)]">
                          {g.type_label} · {g.member_count} {g.member_count === 1 ? "membro" : "membri"}
                        </p>
                        {g.description ? <p className="mt-1 line-clamp-2 text-[12.5px] text-[color:var(--hmr-muted)]">{g.description}</p> : null}
                      </div>
                    </div>
                    <div className="mt-2">
                      {g.my_status === "member" ? (
                        <Link href={`/v2/groups/${encodeURIComponent(g.id)}`} className="ui-btn min-h-[44px] w-full justify-center">
                          Apri
                        </Link>
                      ) : g.my_status === "requested" ? (
                        <button type="button" disabled className="ui-btn min-h-[44px] w-full justify-center opacity-70">
                          Richiesta inviata
                        </button>
                      ) : g.join_mode === "invite" ? (
                        <p className="text-[12px] text-[color:var(--hmr-muted)]">Solo su invito: chiedi un link a un admin.</p>
                      ) : (
                        <button type="button" disabled={joinBusy === g.id} onClick={() => void joinGroup(g)} className="ui-btn ui-btn-primary min-h-[44px] w-full justify-center disabled:opacity-50">
                          {joinBusy === g.id ? "Un attimo…" : g.join_mode === "open" ? "Entra" : "Chiedi di entrare"}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {err && !showCreate ? <p role="alert" className="mt-4 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
      </div>
    </div>
  );
}
