"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GroupRouteDto } from "@/app/api/v2/groups/[id]/outings/route";
import V2GroupMembers from "@/components/v2/V2GroupMembers";
import V2GroupRsvp from "@/components/v2/V2GroupRsvp";
import Icon from "@/components/v2/ui/Icon";
import V2ReportButton from "@/components/v2/V2ReportButton";
import { OutingCardList, outingHref } from "@/components/v2/V2OutingList";
import type { GroupMemberRole, GroupType } from "@/lib/db";
import { fetchJson } from "@/lib/fetch-json";
import {
  activeMentionQuery,
  applyMention,
  canGroup,
  JOIN_MODE_LABELS,
  suggestMentions,
  type GroupJoinMode,
  type GroupVisibility,
} from "@/lib/groups-pure";
import { chatTime, splitMentions } from "@/lib/social-pure";
import type { OutingDto } from "@/lib/outings-types";
import { outingNewHref, outingPlanHref, routeEditorHref, SPORTS } from "@/lib/sports";

type Props = {
  groupId: string;
  username: string;
  isAdmin?: boolean;
};

type GroupDetail = {
  id: string;
  name: string;
  type: GroupType;
  type_label: string;
  description: string;
  member_count: number;
  members: Array<{ username: string; role: GroupMemberRole }>;
  route_id: string | null;
  created_by: string;
  visibility?: GroupVisibility;
  join_mode?: GroupJoinMode;
};

type Message = {
  id: string;
  from_user: string;
  body: string;
  created_at: number;
  edited_at?: number | null;
};

const POLL_MS = 5000;

function formatMsgTime(ts: number): string {
  return chatTime(ts);
}

function dayLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, new Date(now))) return "Oggi";
  if (same(d, new Date(now - 86_400_000))) return "Ieri";
  return d.toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long" });
}

export default function V2GroupDetail({ groupId, username, isAdmin = false }: Props) {
  const router = useRouter();
  const bottomRef = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState<GroupDetail | null>(null);
  const [myRole, setMyRole] = useState<GroupMemberRole | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [tab, setTab] = useState<"chat" | "members" | "outings" | "routes" | "settings">("chat");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(true);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [caret, setCaret] = useState(0);
  const [mentionIdx, setMentionIdx] = useState(0);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [delMsgId, setDelMsgId] = useState<string | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [outings, setOutings] = useState<OutingDto[]>([]);
  const [routes, setRoutes] = useState<GroupRouteDto[]>([]);
  const [routeInput, setRouteInput] = useState("");
  const avatarRef = useRef<HTMLInputElement>(null);
  const lastTsRef = useRef(0);
  const chatRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [newBelow, setNewBelow] = useState(0);
  const [pending, setPending] = useState<{ id: string; body: string; failed: boolean }[]>([]);

  const loadGroup = useCallback(async () => {
    const res = await fetch(`/api/v2/groups/${encodeURIComponent(groupId)}`);
    const data = (await res.json()) as {
      error?: string;
      group?: GroupDetail;
      my_role?: GroupMemberRole;
      muted?: boolean;
    };
    if (!res.ok) throw new Error(data.error ?? "Gruppo non trovato");
    setGroup(data.group ?? null);
    setMyRole(data.my_role ?? null);
    setMuted(!!data.muted);
  }, [groupId]);

  const loadMessages = useCallback(
    async (initial = false) => {
      const since = initial ? 0 : lastTsRef.current;
      const url =
        since > 0
          ? `/api/v2/groups/${encodeURIComponent(groupId)}/messages?since=${since}`
          : `/api/v2/groups/${encodeURIComponent(groupId)}/messages`;
      const res = await fetch(url);
      const data = (await res.json()) as { error?: string; messages?: Message[] };
      if (!res.ok) throw new Error(data.error ?? "Messaggi non caricati");
      const incoming = data.messages ?? [];
      if (initial) {
        setMessages(incoming);
      } else if (incoming.length > 0) {
        setMessages((prev) => {
          const ids = new Set(prev.map((m) => m.id));
          const merged = [...prev];
          for (const m of incoming) {
            if (!ids.has(m.id)) merged.push(m);
          }
          return merged;
        });
      }
      if (incoming.length > 0) {
        lastTsRef.current = Math.max(lastTsRef.current, ...incoming.map((m) => m.created_at));
      }
    },
    [groupId]
  );

  const loadOutings = useCallback(async () => {
    const res = await fetch(`/api/v2/groups/${encodeURIComponent(groupId)}/outings`);
    const data = (await res.json()) as { outings?: OutingDto[]; routes?: GroupRouteDto[] };
    setOutings(data.outings ?? []);
    setRoutes(data.routes ?? []);
  }, [groupId]);

  const loadAll = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      await loadGroup();
      lastTsRef.current = 0;
      await loadMessages(true);
      await loadOutings();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [loadGroup, loadMessages, loadOutings]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void loadMessages(false).catch(() => {});
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [loadMessages]);

  // In fondo automaticamente se l'utente era già in fondo (o ha scritto lui); altrimenti mostra "nuovi messaggi".
  const prevCount = useRef(0);
  useEffect(() => {
    const added = messages.length - prevCount.current;
    const first = prevCount.current === 0;
    prevCount.current = messages.length;
    if (added <= 0) return;
    const last = messages[messages.length - 1];
    if (first || stickRef.current || last?.from_user === username) {
      bottomRef.current?.scrollIntoView({ behavior: first ? "auto" : "smooth" });
      setNewBelow(0);
    } else {
      setNewBelow((n) => n + added);
    }
  }, [messages, username]);

  useEffect(() => {
    if (pending.length) bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [pending.length]);

  const postMessage = async (body: string, tempId: string) => {
    try {
      const res = await fetch(`/api/v2/groups/${encodeURIComponent(groupId)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: Message };
      if (!res.ok) throw new Error(data.error ?? "Invio fallito");
      if (data.message) {
        const m = data.message;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        lastTsRef.current = Math.max(lastTsRef.current, m.created_at);
      }
      setPending((p) => p.filter((x) => x.id !== tempId));
    } catch (e) {
      setPending((p) => p.map((x) => (x.id === tempId ? { ...x, failed: true } : x)));
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const sendMessage = async () => {
    const body = text.trim();
    if (!body || sending) return;
    const tempId = `tmp-${Date.now()}`;
    setText("");
    setErr(null);
    setPending((p) => [...p, { id: tempId, body, failed: false }]);
    setSending(true);
    await postMessage(body, tempId);
    setSending(false);
  };

  const retryPending = async (id: string) => {
    const item = pending.find((p) => p.id === id);
    if (!item) return;
    setErr(null);
    setPending((p) => p.map((x) => (x.id === id ? { ...x, failed: false } : x)));
    await postMessage(item.body, id);
  };

  const deleteGroup = async () => {
    try {
      const res = await fetch(`/api/v2/groups/${encodeURIComponent(groupId)}`, { method: "DELETE" });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Eliminazione fallita");
      router.push("/v2/groups");
    } catch (e) {
      setConfirmDeleteGroup(false);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const toggleMute = async () => {
    const next = !muted;
    setMuted(next);
    try {
      await fetchJson(`/api/v2/groups/${encodeURIComponent(groupId)}/prefs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ muted: next }),
      });
    } catch (e) {
      setMuted(!next);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveSettings = async (patch: { visibility?: GroupVisibility; join_mode?: GroupJoinMode }) => {
    setErr(null);
    try {
      const d = await fetchJson<{ group: GroupDetail }>(`/api/v2/groups/${encodeURIComponent(groupId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      setGroup(d.group);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveEdit = async (id: string) => {
    const body = editText.trim();
    if (!body) return;
    setErr(null);
    try {
      const d = await fetchJson<{ body: string; edited_at: number }>(`/api/v2/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, body: d.body, edited_at: d.edited_at } : m)));
      setEditId(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const deleteMessage = async (id: string) => {
    setErr(null);
    try {
      await fetchJson(`/api/v2/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
      setMessages((prev) => prev.filter((m) => m.id !== id));
      setDelMsgId(null);
    } catch (e) {
      setDelMsgId(null);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveRouteLink = async () => {
    const routeId = routeInput.trim() || null;
    try {
      const res = await fetch(`/api/v2/groups/${encodeURIComponent(groupId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ route_id: routeId }),
      });
      const data = (await res.json()) as { error?: string; group?: GroupDetail };
      if (!res.ok) throw new Error(data.error ?? "Salvataggio fallito");
      setGroup(data.group ?? null);
      await loadOutings();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const uploadAvatar = async (file: File) => {
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await fetch(`/api/v2/groups/${encodeURIComponent(groupId)}/avatar`, {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Upload fallito");
      await loadGroup();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const canDeleteAny = canGroup(myRole, "delete_any_message");

  if (busy) {
    return (
      <div className="flex h-full min-h-0 flex-col" aria-busy="true" aria-label="Caricamento del gruppo">
        <div className="mx-auto w-full max-w-3xl animate-pulse space-y-3 p-4" aria-hidden>
          <span className="block h-6 w-1/2 rounded bg-[color:var(--hmr-elev)]" />
          <span className="block h-4 w-1/3 rounded bg-[color:var(--hmr-elev)]" />
          <span className="block h-9 w-full rounded-lg bg-[color:var(--hmr-elev)]" />
          <span className="block h-64 w-full rounded-lg bg-[color:var(--hmr-elev)]" />
        </div>
      </div>
    );
  }

  if (!group) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <p className="p-4 text-sm text-[color:var(--hmr-danger)]">{err ?? "Gruppo non trovato"}</p>
        <Link href="/v2/groups" className="inline-flex min-h-[44px] items-center px-4 text-[13px] text-[color:var(--hmr-accent)]">
          ← Torna ai gruppi
        </Link>
      </div>
    );
  }

  const memberNames = group.members.map((m) => m.username);
  const memberSet = new Set(memberNames);
  const mq = tab === "chat" ? activeMentionQuery(text, caret) : null;
  const suggestions = mq ? suggestMentions(memberNames, mq.query, [username]) : [];
  const pickMention = (u: string) => {
    if (!mq) return;
    const r = applyMention(text, caret, mq.start, u);
    setText(r.text);
    setCaret(r.caret);
    window.setTimeout(() => {
      taRef.current?.focus();
      taRef.current?.setSelectionRange(r.caret, r.caret);
    }, 0);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mx-auto flex w-full max-w-3xl min-h-0 flex-1 flex-col p-4">
        <div className="shrink-0">
          <Link href="/v2/groups" className="-ml-2 inline-flex min-h-[44px] items-center px-2 text-[13px] text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-text)] active:text-[color:var(--hmr-text)]">
            ← Gruppi
          </Link>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="break-words text-xl font-semibold">{group.name}</h1>
              <p className="text-[12px] text-[color:var(--hmr-muted)]">
                {group.type_label} · {group.member_count} membri
              </p>
              {group.description ? (
                <p className="mt-1 break-words text-sm text-[color:var(--hmr-muted)]">{group.description}</p>
              ) : null}
              {group.route_id ? (
                <button type="button" onClick={() => setTab("routes")} className="inline-flex min-h-[44px] items-center text-[13px] text-[color:var(--hmr-accent)]">
                  Traccia del gruppo →
                </button>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => void toggleMute()}
              aria-pressed={muted}
              aria-label={muted ? "Riattiva le notifiche del gruppo" : "Silenzia il gruppo"}
              title={muted ? "Notifiche silenziate: tocca per riattivarle" : "Silenzia le notifiche di questo gruppo"}
              className={`ui-btn ui-btn-sm min-h-[44px] shrink-0 ${muted ? "ui-btn-primary" : "ui-btn-ghost"}`}
            >
              <Icon name="bell" size={16} /> {muted ? "Silenziato" : "Silenzia"}
            </button>
          </div>

          <div className="mt-3 max-h-[38dvh] shrink-0 overflow-y-auto overscroll-contain empty:hidden">
            <V2GroupRsvp groupId={groupId} username={username} outings={outings} groupName={group.name} myRole={myRole} limit={1} onShowAll={() => setTab("outings")} />
          </div>

          <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Sezioni del gruppo">
            {(
              [
                { id: "chat", label: "Messaggi" },
                { id: "outings", label: `Gite${outings.length ? ` · ${outings.length}` : ""}` },
                { id: "routes", label: `Tracce${routes.length ? ` · ${routes.length}` : ""}` },
                { id: "members", label: "Membri" },
                ...(myRole === "owner" ? [{ id: "settings", label: "Impostazioni" } as const] : []),
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => {
                  setTab(t.id);
                  if (t.id === "settings") setRouteInput(group.route_id ?? "");
                }}
                className={
                  tab === t.id
                    ? "min-h-[44px] rounded-lg bg-[color:var(--hmr-accent)] px-3 text-[13px] font-medium text-[color:var(--hmr-bg)]"
                    : "min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] px-3 text-[13px] active:bg-[color:var(--hmr-elev)]"
                }
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {tab === "chat" ? (
          <>
            <div
              ref={chatRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
                if (stickRef.current) setNewBelow(0);
              }}
              className="relative mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-lg border border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-elev)]/30 p-3"
            >
              {messages.length === 0 && pending.length === 0 ? (
                <p className="text-center text-sm text-[color:var(--hmr-muted)]">
                  Nessun messaggio. Scrivi il primo!
                </p>
              ) : (
                <ul className="grid gap-2">
                  {messages.map((m, i) => {
                    const mine = m.from_user === username;
                    const prev = messages[i - 1];
                    const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
                    return (
                      <li
                        key={m.id}
                        className={`flex flex-col ${mine ? "items-end" : "items-start"}`}
                      >
                        {newDay ? (
                          <span className="mx-auto mb-1 mt-1 rounded-full bg-[color:var(--hmr-elev)] px-2.5 py-0.5 text-[11px] text-[color:var(--hmr-muted)]">
                            {dayLabel(m.created_at)}
                          </span>
                        ) : null}
                        <div
                          className={
                            mine
                              ? "max-w-[85%] rounded-lg rounded-br-md bg-[color:var(--hmr-accent)] px-3 py-2 text-sm text-[color:var(--hmr-bg)]"
                              : "max-w-[85%] rounded-lg rounded-bl-md border border-[color:var(--hmr-border)]/60 bg-[color:var(--hmr-surface)] px-3 py-2 text-sm"
                          }
                        >
                          {!mine ? (
                            <Link
                              href={`/v2/u/${encodeURIComponent(m.from_user)}`}
                              className="inline-flex min-h-[28px] items-center text-[12px] font-medium text-[color:var(--hmr-accent)]"
                            >
                              @{m.from_user}
                            </Link>
                          ) : null}
                          {editId === m.id ? (
                            <div className="grid gap-1.5">
                              <textarea
                                value={editText}
                                maxLength={2000}
                                rows={2}
                                autoFocus
                                aria-label="Modifica messaggio"
                                onChange={(ev) => setEditText(ev.target.value)}
                                className="w-full min-w-0 rounded-lg border border-[color:var(--hmr-border)] bg-[color:var(--hmr-bg)] px-2 py-1.5 text-base text-[color:var(--hmr-text)]"
                              />
                              <span className="flex gap-2">
                                <button type="button" onClick={() => void saveEdit(m.id)} disabled={!editText.trim()} className="ui-btn ui-btn-sm min-h-[44px] flex-1 disabled:opacity-50">
                                  Salva
                                </button>
                                <button type="button" onClick={() => setEditId(null)} className="ui-btn ui-btn-sm min-h-[44px] flex-1">
                                  Annulla
                                </button>
                              </span>
                            </div>
                          ) : (
                            <p className="whitespace-pre-wrap break-words">
                              {splitMentions(m.body, memberSet).map((part, k) =>
                                part.type === "mention" ? (
                                  <span key={k} className={`font-semibold ${part.username === username ? "underline" : ""}`}>
                                    {part.text}
                                  </span>
                                ) : (
                                  <span key={k}>{part.text}</span>
                                ),
                              )}
                            </p>
                          )}
                          {delMsgId === m.id ? (
                            <div className="mt-1 rounded-lg border border-[color:var(--hmr-danger)]/50 bg-[color:var(--hmr-bg)] p-2 text-[color:var(--hmr-text)]" role="alertdialog" aria-label="Conferma eliminazione">
                              <p className="text-[12px]">Eliminare questo messaggio?</p>
                              <span className="mt-1.5 flex gap-2">
                                <button type="button" onClick={() => void deleteMessage(m.id)} className="ui-btn ui-btn-danger ui-btn-sm min-h-[44px] flex-1">
                                  Elimina
                                </button>
                                <button type="button" onClick={() => setDelMsgId(null)} className="ui-btn ui-btn-sm min-h-[44px] flex-1">
                                  Annulla
                                </button>
                              </span>
                            </div>
                          ) : (
                            <p
                              className={`mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] ${mine ? "text-[color:var(--hmr-bg)]/70" : "text-[color:var(--hmr-muted)]"}`}
                            >
                              {formatMsgTime(m.created_at)}
                              {m.edited_at ? <span>modificato</span> : null}
                              {!mine ? <V2ReportButton targetType="group_message" targetId={m.id} /> : null}
                              {mine && editId !== m.id ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditId(m.id);
                                    setEditText(m.body);
                                  }}
                                  className="-my-3 inline-flex min-h-[44px] items-center px-1 underline"
                                >
                                  Modifica
                                </button>
                              ) : null}
                              {mine || canDeleteAny ? (
                                <button type="button" onClick={() => setDelMsgId(m.id)} className="-my-3 inline-flex min-h-[44px] items-center px-1 underline">
                                  Elimina
                                </button>
                              ) : null}
                            </p>
                          )}
                        </div>
                      </li>
                    );
                  })}
                  {pending.map((p) => (
                    <li key={p.id} className="flex flex-col items-end">
                      <div className="max-w-[85%] rounded-lg rounded-br-md bg-[color:var(--hmr-accent)] px-3 py-2 text-sm text-[color:var(--hmr-bg)] opacity-70">
                        <p className="whitespace-pre-wrap break-words">{p.body}</p>
                      </div>
                      {p.failed ? (
                        <button type="button" onClick={() => void retryPending(p.id)} className="mt-0.5 min-h-[44px] text-[12px] text-[color:var(--hmr-danger)] underline">
                          Non inviato. Riprova
                        </button>
                      ) : (
                        <span className="mt-0.5 text-[11px] text-[color:var(--hmr-muted)]">Invio…</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <div ref={bottomRef} />
            </div>
            {newBelow > 0 ? (
              <button
                type="button"
                onClick={() => {
                  bottomRef.current?.scrollIntoView({ behavior: "smooth" });
                  setNewBelow(0);
                }}
                className="ui-btn ui-btn-sm ui-btn-primary mx-auto -mb-1 mt-1 min-h-[44px] shrink-0"
              >
                {newBelow === 1 ? "1 nuovo messaggio" : `${newBelow} nuovi messaggi`} ↓
              </button>
            ) : null}

            <div className="relative mt-3 flex shrink-0 gap-2">
              {suggestions.length > 0 ? (
                <ul role="listbox" aria-label="Menziona un membro" className="ui-card absolute bottom-full left-0 right-0 z-10 mb-1 overflow-hidden p-1">
                  {suggestions.map((u, i) => (
                    <li key={u} role="option" aria-selected={i === mentionIdx}>
                      <button
                        type="button"
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={() => pickMention(u)}
                        className={`flex min-h-[44px] w-full items-center rounded-lg px-3 text-left text-sm ${i === mentionIdx ? "bg-[color:var(--hmr-accent)]/15" : ""}`}
                      >
                        @{u}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <textarea
                ref={taRef}
                value={text}
                rows={1}
                maxLength={2000}
                onChange={(ev) => {
                  setText(ev.target.value);
                  setCaret(ev.target.selectionStart ?? ev.target.value.length);
                  setMentionIdx(0);
                }}
                onSelect={(ev) => setCaret(ev.currentTarget.selectionStart ?? 0)}
                enterKeyHint="send"
                autoCapitalize="sentences"
                placeholder="Scrivi un messaggio… (@ per menzionare)"
                aria-label="Scrivi un messaggio"
                className="max-h-28 min-h-[44px] min-w-0 flex-1 resize-none rounded-xl border border-[color:var(--hmr-border)] bg-transparent px-3 py-2.5 text-base sm:text-sm"
                onKeyDown={(ev) => {
                  if (suggestions.length > 0) {
                    if (ev.key === "ArrowDown") {
                      ev.preventDefault();
                      setMentionIdx((i) => (i + 1) % suggestions.length);
                      return;
                    }
                    if (ev.key === "ArrowUp") {
                      ev.preventDefault();
                      setMentionIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                      return;
                    }
                    if (ev.key === "Enter" || ev.key === "Tab") {
                      ev.preventDefault();
                      pickMention(suggestions[Math.min(mentionIdx, suggestions.length - 1)]);
                      return;
                    }
                    if (ev.key === "Escape") {
                      setCaret(0);
                      return;
                    }
                  }
                  if (ev.key === "Enter" && !ev.shiftKey) {
                    ev.preventDefault();
                    void sendMessage();
                  }
                }}
              />
              <button
                type="button"
                disabled={sending || !text.trim()}
                onClick={() => void sendMessage()}
                className="min-h-[44px] min-w-[64px] rounded-xl bg-[color:var(--hmr-accent)] px-4 py-2.5 text-[13px] font-medium text-[color:var(--hmr-bg)] disabled:opacity-50"
              >
                Invia
              </button>
            </div>
          </>
        ) : tab === "members" ? (
          <V2GroupMembers
            groupId={groupId}
            username={username}
            myRole={myRole}
            members={group.members}
            onChanged={loadGroup}
            onLeft={() => router.push("/v2/groups")}
          />
        ) : tab === "outings" ? (
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <p className="w-full text-[12px] text-[color:var(--hmr-muted)]">Le uscite del gruppo, in programma e fatte.</p>
              <Link href={outingNewHref(null, groupId)} className="inline-flex min-h-[44px] items-center text-[13px] text-[color:var(--hmr-accent)]">
                + Aggiungi gita
              </Link>
              <button type="button" onClick={() => setTab("routes")} className="inline-flex min-h-[44px] items-center text-[13px] text-[color:var(--hmr-accent)]">
                + Pianifica su una traccia
              </button>
            </div>
            <V2GroupRsvp groupId={groupId} username={username} outings={outings} groupName={group.name} myRole={myRole} />
            <OutingCardList
              outings={outings}
              emptyText="Nessuna gita del gruppo. Aggiungine una già fatta, oppure pianificane una su una traccia e condividila con il gruppo."
            />
          </div>
        ) : tab === "routes" ? (
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <p className="w-full text-[12px] text-[color:var(--hmr-muted)]">
                Le tracce su cui il gruppo va: riusabili, ognuna con le sue gite.
              </p>
              <Link href="/v2/plan" className="inline-flex min-h-[44px] items-center text-[13px] text-[color:var(--hmr-accent)]">
                + Nuova traccia
              </Link>
            </div>
            {routes.length === 0 ? (
              <p className="text-sm text-[color:var(--hmr-muted)]">
                Nessuna traccia ancora: compaiono qui quando una gita viene condivisa con il gruppo
                {myRole === "owner" ? " o quando ne colleghi una dalle impostazioni" : ""}.
              </p>
            ) : (
              <ul className="grid gap-2">
                {routes.map((r) => {
                  const sport = SPORTS[r.activity];
                  return (
                    <li key={r.id} className="hmr-panel rounded-xl border border-[color:var(--hmr-border)]/60 px-3 py-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{r.name}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] tabular-nums text-[color:var(--hmr-muted)]">
                            <span className="inline-flex items-center gap-1">
                              <span className="h-2 w-2 rounded-full" style={{ background: sport.color }} aria-hidden />
                              {sport.shortLabel}
                            </span>
                            · {r.length_km.toFixed(1)} km · +{Math.round(r.elev_gain_m)} m · di @{r.owner}
                          </p>
                          <p className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">
                            {r.planned_count + r.done_count === 0
                              ? "Nessuna gita del gruppo"
                              : [
                                  r.planned_count ? `${r.planned_count} in programma` : "",
                                  r.done_count ? `${r.done_count} ${r.done_count === 1 ? "fatta" : "fatte"}` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                            {r.linked ? " · traccia del gruppo" : ""}
                          </p>
                        </div>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-4 text-[13px]">
                        {r.can_open ? (
                          <>
                            <Link href={routeEditorHref(r.activity, r.id)} className="inline-flex min-h-[44px] items-center text-[color:var(--hmr-accent)]">
                              Apri traccia
                            </Link>
                            <Link href={outingPlanHref(r.activity, r.id, null, groupId)} className="inline-flex min-h-[44px] items-center text-[color:var(--hmr-accent)]">
                              + Pianifica gita del gruppo
                            </Link>
                          </>
                        ) : r.latest_outing_id ? (
                          <Link href={outingHref(r.latest_outing_id)} className="inline-flex min-h-[44px] items-center text-[color:var(--hmr-accent)]">
                            Traccia privata: vedila dall&apos;ultima gita
                          </Link>
                        ) : (
                          <span className="py-2 text-[color:var(--hmr-muted)]">Traccia privata di @{r.owner}</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : tab === "settings" && myRole === "owner" ? (
          <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain">
            <div>
              <p className="text-xs font-medium">Visibilità</p>
              <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Visibilità del gruppo">
                {(
                  [
                    { v: "private", label: "Privato", hint: "Solo chi invitate" },
                    { v: "public", label: "Pubblico", hint: "Compare in Scopri gruppi" },
                  ] as const
                ).map((o) => (
                  <button
                    key={o.v}
                    type="button"
                    aria-pressed={(group.visibility ?? "private") === o.v}
                    onClick={() => void saveSettings({ visibility: o.v })}
                    className={`ui-btn min-h-[44px] flex-col !items-start text-left ${(group.visibility ?? "private") === o.v ? "ui-btn-primary" : ""}`}
                  >
                    <span>{o.label}</span>
                    <span className="text-[11px] font-normal opacity-80">{o.hint}</span>
                  </button>
                ))}
              </div>
              {group.visibility === "public" ? (
                <label className="mt-2 grid gap-1 text-[12px]">
                  Come si entra
                  <select
                    value={group.join_mode ?? "invite"}
                    onChange={(ev) => void saveSettings({ join_mode: ev.target.value as GroupJoinMode })}
                    className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 text-base"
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
            <div className="rounded-lg border border-[color:var(--hmr-danger)]/40 p-3">
              <p className="text-xs font-medium text-[color:var(--hmr-danger)]">Elimina gruppo</p>
              {confirmDeleteGroup ? (
                <div role="alertdialog" aria-label="Conferma eliminazione del gruppo">
                  <p className="mt-1 text-[12.5px]">Il gruppo, i messaggi e gli inviti verranno eliminati per tutti. Non si può annullare.</p>
                  <div className="mt-2 flex gap-2">
                    <button type="button" onClick={() => void deleteGroup()} className="ui-btn ui-btn-danger ui-btn-sm min-h-[44px] flex-1">
                      Elimina definitivamente
                    </button>
                    <button type="button" onClick={() => setConfirmDeleteGroup(false)} className="ui-btn ui-btn-sm min-h-[44px] flex-1">
                      Annulla
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmDeleteGroup(true)} className="ui-btn ui-btn-sm ui-btn-ghost mt-1 min-h-[44px] text-[color:var(--hmr-danger)]">
                  <Icon name="trash" size={15} /> Elimina gruppo…
                </button>
              )}
            </div>
            <div>
              <p className="text-xs font-medium">Traccia del gruppo</p>
              <p className="mt-0.5 text-[12px] text-[color:var(--hmr-muted)]">
                Incolla l&apos;ID di una traccia (il valore dopo <code>route=</code> nell&apos;indirizzo del planner).
              </p>
              <div className="mt-2 flex gap-2">
                <input
                  value={routeInput}
                  onChange={(e) => setRouteInput(e.target.value)}
                  placeholder="ID traccia"
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete="off"
                  enterKeyHint="done"
                  aria-label="ID traccia del gruppo"
                  className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                />
                <button type="button" onClick={() => void saveRouteLink()} className="ui-btn min-h-[44px]">
                  Salva
                </button>
              </div>
            </div>
            <div>
              <p className="text-xs font-medium">Avatar gruppo</p>
              <input
                ref={avatarRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAvatar(f);
                }}
              />
              <button
                type="button"
                onClick={() => avatarRef.current?.click()}
                className="mt-1 inline-flex min-h-[44px] items-center text-[13px] text-[color:var(--hmr-accent)]"
              >
                Carica avatar
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <p className="text-sm text-[color:var(--hmr-muted)]">Seleziona una scheda.</p>
          </div>
        )}

        {err ? <p role="alert" className="mt-2 shrink-0 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
      </div>
    </div>
  );
}
