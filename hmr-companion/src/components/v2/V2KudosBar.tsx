"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { autolink, commentsLabel, kudosLabel, kudosSummaryText, timeAgoIt } from "@/lib/feed/pure";
import V2ReportButton from "@/components/v2/V2ReportButton";
import V2CertBadge from "@/components/v2/V2CertBadge";
import { splitMentions } from "@/lib/social-pure";
import {
  COMMENT_MAX_LEN,
  type CommentDto,
  type FeedItemType,
  type FeedPerson,
  type KudosSummary,
} from "@/lib/feed/types";

export type KudosBarInitial = {
  kudos: KudosSummary;
  comments_count: number;
  comments_latest: CommentDto[];
};

type Props = {
  itemType: FeedItemType;
  itemId: string;
  /** Dati già caricati (feed). Senza, la barra li scarica da sola (scheda gita). */
  initial?: KudosBarInitial;
};

const COLLAPSED_COMMENTS = 2;

function Avatar({ p, size = 22 }: { p: FeedPerson; size?: number }) {
  const initial = (p.display_name || p.username).slice(0, 1).toUpperCase();
  return p.avatar_url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={p.avatar_url} alt="" width={size} height={size} className="rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span
      className="grid shrink-0 place-items-center rounded-full bg-[color:var(--hmr-elev)] text-[11px] font-semibold"
      style={{ width: size, height: size }}
      aria-hidden
    >
      {initial}
    </span>
  );
}

function CommentText({ text }: { text: string }) {
  return (
    <span className="whitespace-pre-line break-words">
      {autolink(text).map((p, i) =>
        p.type === "link" ? (
          <a
            key={i}
            href={p.href}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            className="text-[color:var(--hmr-accent)] underline-offset-2 hover:underline"
          >
            {p.text}
          </a>
        ) : (
          <span key={i}>
            {splitMentions(p.text).map((m, j) =>
              m.type === "mention" ? (
                <Link key={j} href={`/v2/u/${encodeURIComponent(m.username ?? "")}`} className="font-semibold text-[color:var(--hmr-accent)] hover:underline">
                  {m.text}
                </Link>
              ) : (
                <span key={j}>{m.text}</span>
              ),
            )}
          </span>
        ),
      )}
    </span>
  );
}

/** Barra complimenti + commenti (feed e scheda gita). */
export default function V2KudosBar({ itemType, itemId, initial }: Props) {
  const [kudos, setKudos] = useState<KudosSummary>(initial?.kudos ?? { count: 0, mine: false, recent: [] });
  const [count, setCount] = useState(initial?.comments_count ?? 0);
  const [comments, setComments] = useState<CommentDto[]>(initial?.comments_latest ?? []);
  const [full, setFull] = useState(initial ? initial.comments_count <= initial.comments_latest.length : false);
  const [open, setOpen] = useState(false); // campo di scrittura
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [people, setPeople] = useState<(FeedPerson & { created_at: number })[] | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const q = `item_type=${encodeURIComponent(itemType)}&item_id=${encodeURIComponent(itemId)}`;

  const loadAll = useCallback(async () => {
    try {
      const d = await fetchJson<{ comments: CommentDto[] }>(`/api/v2/comments?${q}`);
      setComments(d.comments);
      setCount(d.comments.length);
      setFull(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [q]);

  // Scheda gita: nessun dato iniziale, scarico tutto.
  useEffect(() => {
    if (initial) return;
    let alive = true;
    void Promise.all([
      fetchJson<{ kudos: KudosSummary }>(`/api/v2/kudos?${q}`),
      fetchJson<{ comments: CommentDto[] }>(`/api/v2/comments?${q}`),
    ])
      .then(([k, c]) => {
        if (!alive) return;
        setKudos(k.kudos);
        setComments(c.comments);
        setCount(c.comments.length);
        setFull(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [initial, q]);

  const toggleKudos = async () => {
    const prev = kudos;
    setKudos({ ...kudos, mine: !kudos.mine, count: Math.max(0, kudos.count + (kudos.mine ? -1 : 1)) });
    setPeople(null);
    try {
      const d = await fetchJson<{ kudos: KudosSummary }>("/api/v2/kudos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_type: itemType, item_id: itemId, on: !prev.mine }),
      });
      setKudos(d.kudos);
    } catch (e) {
      setKudos(prev);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const showPeople = async () => {
    if (people) return setPeople(null);
    try {
      const d = await fetchJson<{ users: (FeedPerson & { created_at: number })[] }>(`/api/v2/kudos?${q}`);
      setPeople(d.users);
    } catch {
      /* ignora */
    }
  };

  const send = async () => {
    const body = draft.trim();
    if (!body || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const d = await fetchJson<{ comment: CommentDto }>("/api/v2/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_type: itemType, item_id: itemId, body }),
      });
      setComments((c) => [...c, d.comment]);
      setCount((n) => n + 1);
      setDraft("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await fetchJson(`/api/v2/comments/${encodeURIComponent(id)}`, { method: "DELETE" });
      setComments((c) => c.filter((x) => x.id !== id));
      setCount((n) => Math.max(0, n - 1));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveEdit = async () => {
    const body = editDraft.trim();
    if (!editId || !body || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const d = await fetchJson<{ comment: CommentDto }>(`/api/v2/comments/${encodeURIComponent(editId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      setComments((c) => c.map((x) => (x.id === d.comment.id ? d.comment : x)));
      setEditId(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const shown = expanded ? comments : comments.slice(-COLLAPSED_COMMENTS);
  const hidden = count - shown.length;
  const summary = kudosSummaryText(
    kudos.recent.map((p) => p.display_name),
    kudos.count,
  );

  return (
    <div className="text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void toggleKudos()}
          aria-pressed={kudos.mine}
          className={`ui-btn ui-btn-sm ${kudos.mine ? "ui-btn-primary" : ""}`}
          title={kudos.mine ? "Togli il complimento" : "Fai i complimenti"}
        >
          <span aria-hidden>👏</span>
          {kudos.count ? kudosLabel(kudos.count) : "Complimenti"}
        </button>
        <button
          type="button"
          className="ui-btn ui-btn-sm ui-btn-ghost"
          onClick={() => {
            setOpen(true);
            setTimeout(() => inputRef.current?.focus(), 0);
          }}
        >
          <span aria-hidden>💬</span>
          {commentsLabel(count)}
        </button>
      </div>

      {kudos.count > 0 ? (
        <button
          type="button"
          onClick={() => void showPeople()}
          className="-mb-1 mt-0.5 flex min-h-[44px] items-center text-left text-[12px] text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-text)] active:text-[color:var(--hmr-text)]"
        >
          Complimenti da {summary}
        </button>
      ) : null}
      {people ? (
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {people.map((p) => (
            <li key={p.username}>
              <Link
                href={`/v2/u/${encodeURIComponent(p.username)}`}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-[color:var(--hmr-border)] py-0.5 pl-0.5 pr-2.5 text-[12px] hover:border-[color:var(--hmr-faint)]"
              >
                <Avatar p={p} size={18} />
                {p.display_name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      {count > 0 ? (
        <div className="mt-2 space-y-1.5">
          {hidden > 0 ? (
            <button
              type="button"
              className="flex min-h-[44px] items-center text-[12px] text-[color:var(--hmr-accent)] hover:underline active:underline"
              onClick={() => {
                setExpanded(true);
                if (!full) void loadAll();
              }}
            >
              Mostra tutti i {count} commenti
            </button>
          ) : null}
          <ul className="space-y-1.5">
            {shown.map((c) => (
              <li key={c.id} className="flex items-start gap-2">
                <Avatar p={c.user} />
                <div className="min-w-0 flex-1 leading-snug">
                  <Link href={`/v2/u/${encodeURIComponent(c.user.username)}`} className="font-semibold hover:underline active:underline">
                    {c.user.display_name} <V2CertBadge username={c.user.username} />
                  </Link>{" "}
                  {editId === c.id ? (
                    <span className="mt-1 flex flex-wrap items-end gap-2">
                      <textarea
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value.slice(0, COMMENT_MAX_LEN))}
                        rows={2}
                        autoFocus
                        aria-label="Modifica commento"
                        className="min-h-[44px] min-w-0 basis-full resize-y rounded-md border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2.5 py-1.5 text-[16px] sm:text-[13px] outline-none focus:border-[color:var(--hmr-accent)]"
                      />
                      <button type="button" disabled={busy || !editDraft.trim()} onClick={() => void saveEdit()} className="ui-btn ui-btn-sm ui-btn-primary">
                        Salva
                      </button>
                      <button type="button" onClick={() => setEditId(null)} className="ui-btn ui-btn-sm ui-btn-ghost">
                        Annulla
                      </button>
                    </span>
                  ) : (
                    <>
                      <CommentText text={c.body} />
                      <span className="ml-1.5 text-[11px] tabular-nums text-[color:var(--hmr-faint)]">
                        {timeAgoIt(c.created_at)}
                        {c.edited ? " · modificato" : ""}
                      </span>
                      {c.can_edit ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditId(c.id);
                            setEditDraft(c.body);
                          }}
                          className="ml-1.5 inline-flex min-h-[44px] items-center px-1.5 text-[12px] text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-text)] active:text-[color:var(--hmr-text)]"
                        >
                          Modifica
                        </button>
                      ) : null}
                      {!c.can_edit ? <span className="ml-1.5"><V2ReportButton targetType="comment" targetId={c.id} /></span> : null}
                      {c.can_delete ? (
                        <button
                          type="button"
                          onClick={() => void remove(c.id)}
                          className="ml-1.5 inline-flex min-h-[44px] items-center px-1.5 text-[12px] text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-danger)] active:text-[color:var(--hmr-danger)]"
                          aria-label="Elimina commento"
                        >
                          Elimina
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {open || count > 0 ? (
        <form
          className="mt-2 flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, COMMENT_MAX_LEN))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void send();
              }
            }}
            rows={1}
            maxLength={COMMENT_MAX_LEN}
            enterKeyHint="send"
            placeholder="Scrivi un commento… usa @nome per citare"
            aria-label="Scrivi un commento"
            className="min-h-[44px] min-w-0 flex-1 resize-y rounded-md border border-[color:var(--hmr-border)] bg-[color:var(--hmr-surface)] px-2.5 py-2 text-[16px] sm:text-[12.5px] outline-none focus:border-[color:var(--hmr-accent)]"
          />
          <button type="submit" disabled={busy || !draft.trim()} className="ui-btn ui-btn-sm ui-btn-primary">
            Invia
          </button>
        </form>
      ) : null}
      {err ? <p className="mt-1 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
    </div>
  );
}
