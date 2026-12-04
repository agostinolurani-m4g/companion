"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";

type Preview = {
  group_id: string;
  name: string;
  type_label: string;
  description: string;
  member_count: number;
  expires_at: number;
  already_member: boolean;
};

/** Anteprima del gruppo da un link d'invito, con il pulsante "Entra". */
export default function GroupJoinClient({ token }: { token: string }) {
  const router = useRouter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "invalid">("loading");
  const [err, setErr] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const url = `/api/v2/groups/join/${encodeURIComponent(token)}`;

  useEffect(() => {
    let alive = true;
    fetchJson<{ preview: Preview }>(url)
      .then((d) => {
        if (!alive) return;
        setPreview(d.preview);
        setState("ready");
      })
      .catch((e) => {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : String(e));
        setState("invalid");
      });
    return () => {
      alive = false;
    };
  }, [url]);

  const join = async () => {
    setJoining(true);
    setErr(null);
    try {
      const d = await fetchJson<{ group_id: string }>(url, { method: "POST" });
      router.push(`/v2/groups/${encodeURIComponent(d.group_id)}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setJoining(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-md flex-1 p-4">
        <Link href="/v2/groups" className="text-xs text-[color:var(--hmr-muted)] hover:text-[color:var(--hmr-text)]">
          ← Gruppi
        </Link>
        {state === "loading" ? (
          <div className="mt-4 animate-pulse space-y-3" aria-busy="true" aria-label="Caricamento invito">
            <span className="block h-20 rounded-lg bg-[color:var(--hmr-elev)]" />
            <span className="block h-12 rounded-lg bg-[color:var(--hmr-elev)]" />
          </div>
        ) : state === "invalid" || !preview ? (
          <div className="ui-card mt-4 p-5 text-center">
            <p className="text-[14px] font-semibold">Invito non valido</p>
            <p className="mx-auto mt-1 max-w-xs text-[12.5px] text-[color:var(--hmr-muted)]">{err ?? "Il link è scaduto o è stato revocato."} Chiedi a un admin del gruppo di crearne uno nuovo.</p>
            <Link href="/v2/groups" className="ui-btn mt-3 min-h-[44px]">
              Vai ai miei gruppi
            </Link>
          </div>
        ) : (
          <div className="ui-card mt-4 p-5">
            <p className="ui-eyebrow">Sei stato invitato in</p>
            <div className="mt-2 flex items-center gap-3">
              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[color:var(--hmr-accent)]/20 text-xl font-semibold text-[color:var(--hmr-accent)]">
                {preview.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-lg font-semibold">{preview.name}</h1>
                <p className="text-xs text-[color:var(--hmr-muted)]">
                  {preview.type_label} · {preview.member_count} {preview.member_count === 1 ? "membro" : "membri"}
                </p>
              </div>
            </div>
            {preview.description ? <p className="mt-3 text-sm text-[color:var(--hmr-muted)]">{preview.description}</p> : null}
            {preview.already_member ? (
              <Link href={`/v2/groups/${encodeURIComponent(preview.group_id)}`} className="ui-btn ui-btn-primary mt-4 min-h-[44px] w-full justify-center">
                Sei già nel gruppo: aprilo
              </Link>
            ) : (
              <button type="button" disabled={joining} onClick={() => void join()} className="ui-btn ui-btn-primary mt-4 min-h-[44px] w-full justify-center disabled:opacity-50">
                {joining ? "Entro…" : "Entra"}
              </button>
            )}
            {err ? <p role="alert" className="mt-2 text-xs text-[color:var(--hmr-danger)]">{err}</p> : null}
          </div>
        )}
      </div>
    </div>
  );
}
