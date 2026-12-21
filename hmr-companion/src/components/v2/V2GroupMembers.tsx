"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import V2CertBadge from "@/components/v2/V2CertBadge";
import V2GroupInviteLinks from "@/components/v2/V2GroupInviteLinks";
import V2GroupInvitesPanel from "@/components/v2/V2GroupInvitesPanel";
import { fetchJson } from "@/lib/fetch-json";
import { canGroup, canRemoveTarget, type GroupRole } from "@/lib/groups-pure";
import { timeAgoIt } from "@/lib/feed/pure";

type Member = { username: string; role: GroupRole };
type Req = { username: string; message: string; created_at: number };
type Confirm = { kind: "remove" | "leave" | "transfer"; target: string } | null;

const ROLE_LABEL: Record<GroupRole, string> = { owner: "Proprietario", admin: "Admin", member: "Membro" };

type Props = {
  groupId: string;
  username: string;
  myRole: GroupRole | null;
  members: Member[];
  /** Ricarica il gruppo dopo una modifica. */
  onChanged: () => void | Promise<void>;
  /** Chiamata quando l'utente esce dal gruppo. */
  onLeft: () => void;
};

/** Membri del gruppo: ruoli, rimozione, uscita, trasferimento, inviti (username e link) e richieste di ingresso. */
export default function V2GroupMembers({ groupId, username, myRole, members, onChanged, onLeft }: Props) {
  const base = `/api/v2/groups/${encodeURIComponent(groupId)}`;
  const [memberInput, setMemberInput] = useState("");
  const [inviteKey, setInviteKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [requests, setRequests] = useState<Req[]>([]);
  const canInvite = canGroup(myRole, "invite");
  const canApprove = canGroup(myRole, "approve_requests");

  const loadRequests = useCallback(async () => {
    if (!canApprove) return;
    try {
      const d = await fetchJson<{ requests: Req[] }>(`${base}/requests`);
      setRequests(d.requests);
    } catch {
      setRequests([]);
    }
  }, [base, canApprove]);
  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setErr(null);
    setNotice(null);
    try {
      await fn();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const invite = () =>
    run("invite", async () => {
      const u = memberInput.trim().toLowerCase().replace(/^@/, "");
      if (!u) return;
      const d = await fetchJson<{ invited?: string }>(`${base}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u }),
      });
      setMemberInput("");
      setNotice(`Invito inviato a @${d.invited ?? u}. Entra nel gruppo quando accetta.`);
      setInviteKey((k) => k + 1);
    });

  const patchMember = (target: string, action: "promote" | "demote" | "transfer") =>
    run(`${action}:${target}`, async () => {
      await fetchJson(`${base}/members/${encodeURIComponent(target)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      setNotice(action === "promote" ? `@${target} ora è admin.` : action === "demote" ? `@${target} non è più admin.` : `@${target} è il nuovo proprietario.`);
      await onChanged();
    });

  const remove = (target: string) =>
    run(`remove:${target}`, async () => {
      await fetchJson(`${base}/members/${encodeURIComponent(target)}`, { method: "DELETE" });
      if (target === username) {
        onLeft();
        return;
      }
      setNotice(`@${target} rimosso dal gruppo.`);
      await onChanged();
    });

  const answerRequest = (u: string, action: "approve" | "reject") =>
    run(`req:${u}`, async () => {
      await fetchJson(`${base}/requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: u, action }),
      });
      setRequests((r) => r.filter((x) => x.username !== u));
      if (action === "approve") {
        setNotice(`@${u} è entrato nel gruppo.`);
        await onChanged();
      }
    });

  return (
    <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {notice ? <p role="status" className="mb-2 text-[12px] text-[color:var(--hmr-muted)]">{notice}</p> : null}

      {canApprove && requests.length > 0 ? (
        <section className="mb-4" aria-label="Richieste di ingresso">
          <h3 className="ui-eyebrow mb-2">Richieste di ingresso · {requests.length}</h3>
          <ul className="space-y-1.5">
            {requests.map((r) => (
              <li key={r.username} className="ui-card p-3 text-[13px]">
                <p className="flex flex-wrap items-center gap-x-1">
                  <Link href={`/v2/u/${encodeURIComponent(r.username)}`} className="inline-flex min-h-[44px] items-center font-medium hover:underline active:underline">
                    @{r.username}
                  </Link>{" "}
                  <span className="text-[12px] text-[color:var(--hmr-muted)]">· {timeAgoIt(r.created_at)}</span>
                </p>
                {r.message ? <p className="mt-0.5 text-[12.5px] text-[color:var(--hmr-muted)]">&ldquo;{r.message}&rdquo;</p> : null}
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={busy === `req:${r.username}`} onClick={() => void answerRequest(r.username, "approve")} className="ui-btn ui-btn-primary ui-btn-sm min-h-[44px] flex-1">
                    Approva
                  </button>
                  <button type="button" disabled={busy === `req:${r.username}`} onClick={() => void answerRequest(r.username, "reject")} className="ui-btn ui-btn-sm min-h-[44px] flex-1">
                    Rifiuta
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canInvite ? <V2GroupInvitesPanel groupId={groupId} refreshKey={inviteKey} /> : null}
      {canInvite ? (
        <div className="mb-4">
          <div className="flex gap-2">
            <input
              value={memberInput}
              onChange={(e) => setMemberInput(e.target.value)}
              placeholder="username da invitare"
              aria-label="Username da invitare"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              enterKeyHint="send"
              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 text-base"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void invite();
                }
              }}
            />
            <button type="button" disabled={busy === "invite" || !memberInput.trim()} onClick={() => void invite()} className="ui-btn min-h-[44px]">
              Invita
            </button>
          </div>
        </div>
      ) : null}
      {canInvite ? <V2GroupInviteLinks groupId={groupId} /> : null}

      <h3 className="ui-eyebrow mb-2">Membri · {members.length}</h3>
      <ul className="grid gap-2">
        {members.map((m) => {
          const isMe = m.username === username;
          const canRemove = !isMe && canRemoveTarget(myRole, m.role);
          const canLeave = isMe && canGroup(myRole, "leave");
          const ownerActions = myRole === "owner" && !isMe && m.role !== "owner";
          const asking = confirm?.target === m.username ? confirm.kind : null;
          return (
            <li key={m.username} className="ui-card p-3">
              <div className="flex min-h-[44px] items-center gap-2">
                <Link href={`/v2/u/${encodeURIComponent(m.username)}`} className="flex min-h-[44px] min-w-0 items-center truncate text-sm font-medium hover:text-[color:var(--hmr-accent)] active:text-[color:var(--hmr-accent)]">
                  @{m.username}
                </Link>
                <V2CertBadge username={m.username} />
                {isMe ? <span className="shrink-0 text-[11px] text-[color:var(--hmr-muted)]">(tu)</span> : null}
                <span className={`ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] ${m.role === "member" ? "text-[color:var(--hmr-muted)]" : "bg-[color:var(--hmr-accent)]/15 text-[color:var(--hmr-accent)]"}`}>
                  {ROLE_LABEL[m.role]}
                </span>
              </div>
              {asking ? (
                <div className="mt-2 rounded-lg border border-[color:var(--hmr-danger)]/40 p-2.5" role="alertdialog" aria-label="Conferma">
                  <p className="text-[12.5px]">
                    {asking === "remove"
                      ? `Rimuovere @${m.username} dal gruppo?`
                      : asking === "leave"
                        ? "Vuoi uscire dal gruppo?"
                        : `Trasferire la proprietà a @${m.username}? Diventerai admin.`}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      disabled={!!busy}
                      onClick={() => void (asking === "transfer" ? patchMember(m.username, "transfer") : remove(m.username))}
                      className="ui-btn ui-btn-danger ui-btn-sm min-h-[44px] flex-1"
                    >
                      {asking === "remove" ? "Rimuovi" : asking === "leave" ? "Esci" : "Trasferisci"}
                    </button>
                    <button type="button" onClick={() => setConfirm(null)} className="ui-btn ui-btn-sm min-h-[44px] flex-1">
                      Annulla
                    </button>
                  </div>
                </div>
              ) : canRemove || canLeave || ownerActions ? (
                <div className="flex flex-wrap gap-x-1 gap-y-0">
                  {ownerActions && m.role === "member" ? (
                    <button type="button" disabled={!!busy} onClick={() => void patchMember(m.username, "promote")} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px]">
                      Rendi admin
                    </button>
                  ) : null}
                  {ownerActions && m.role === "admin" ? (
                    <button type="button" disabled={!!busy} onClick={() => void patchMember(m.username, "demote")} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px]">
                      Togli admin
                    </button>
                  ) : null}
                  {ownerActions ? (
                    <button type="button" disabled={!!busy} onClick={() => setConfirm({ kind: "transfer", target: m.username })} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px]">
                      Trasferisci proprietà
                    </button>
                  ) : null}
                  {canRemove ? (
                    <button type="button" disabled={!!busy} onClick={() => setConfirm({ kind: "remove", target: m.username })} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px] text-[color:var(--hmr-danger)]">
                      Rimuovi
                    </button>
                  ) : null}
                  {canLeave ? (
                    <button type="button" disabled={!!busy} onClick={() => setConfirm({ kind: "leave", target: m.username })} className="ui-btn ui-btn-sm ui-btn-ghost min-h-[44px] text-[color:var(--hmr-danger)]">
                      Esci dal gruppo
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {myRole === "owner" ? (
        <p className="mt-3 text-[12px] text-[color:var(--hmr-muted)]">Sei il proprietario: per uscire trasferisci la proprietà a un altro membro oppure elimina il gruppo dalle Impostazioni.</p>
      ) : null}
      {err ? <p role="alert" className="mt-2 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
    </div>
  );
}
