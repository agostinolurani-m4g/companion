"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { AppUserRole } from "@/lib/db";
import { useConfirm } from "@/components/v2/ui/ConfirmDialog";
import V2ModerationQueue from "@/components/v2/V2ModerationQueue";
import V2CertificationQueue from "@/components/v2/V2CertificationQueue";

type UserRow = {
  username: string;
  role: AppUserRole;
  active: boolean;
  created_at: number;
};

export default function V2AdminUsers() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<AppUserRole>("user");
  const [creating, setCreating] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/v2/admin/users");
      const data = (await res.json()) as { error?: string; users?: UserRow[] };
      if (!res.ok) throw new Error(data.error ?? "Caricamento fallito");
      setUsers(data.users ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErr(null);
    try {
      const res = await fetch("/api/v2/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, role, active: true }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Creazione fallita");
      setUsername("");
      setPassword("");
      setRole("user");
      void load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  };

  const patchUser = async (u: UserRow, patch: { role?: AppUserRole; active?: boolean; password?: string }) => {
    setErr(null);
    try {
      const res = await fetch(`/api/v2/admin/users/${encodeURIComponent(u.username)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Aggiornamento fallito");
      void load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const resetPassword = async (u: UserRow) => {
    let hint: string | null = null;
    for (;;) {
      const pwd = await confirm({
        title: `Nuova password per ${u.username}`,
        message: hint ?? "Minimo 6 caratteri.",
        confirmLabel: "Imposta password",
        input: { label: "Nuova password", type: "password", autoComplete: "new-password" },
      });
      if (typeof pwd !== "string") return;
      if (pwd.length >= 6) {
        void patchUser(u, { password: pwd });
        return;
      }
      hint = "La password deve avere almeno 6 caratteri. Riprova.";
    }
  };

  const deleteUser = async (u: UserRow) => {
    const ok = await confirm({
      title: `Eliminare l'utente "${u.username}"?`,
      message: "L'account verrà rimosso e l'azione non si può annullare.",
      confirmLabel: "Elimina",
      danger: true,
    });
    if (ok !== true) return;
    setErr(null);
    try {
      const res = await fetch(`/api/v2/admin/users/${encodeURIComponent(u.username)}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Eliminazione fallita");
      void load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-3xl flex-1 p-4">
        <h1 className="text-xl font-semibold">Admin utenti</h1>
        <p className="mt-1 text-sm text-[color:var(--hmr-muted)]">
          Crea e gestisci gli account HMR Companion.
        </p>

        <form
          onSubmit={(e) => void onCreate(e)}
          className="hmr-panel mt-4 grid gap-3 rounded-lg border border-[color:var(--hmr-border)]/80 p-4 sm:grid-cols-2"
        >
          <h2 className="sm:col-span-2 text-sm font-medium">Nuovo utente</h2>
          <label className="text-[12px]">
            <span className="text-[color:var(--hmr-muted)]">Username</span>
            <input
              required
              value={username}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              enterKeyHint="next"
              onChange={(e) => setUsername(e.target.value)}
              className="ui-input mt-1 w-full"
            />
          </label>
          <label className="text-[12px]">
            <span className="text-[color:var(--hmr-muted)]">Password</span>
            <input
              required
              type="password"
              minLength={6}
              autoComplete="new-password"
              enterKeyHint="done"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="ui-input mt-1 w-full"
            />
          </label>
          <label className="text-[12px]">
            <span className="text-[color:var(--hmr-muted)]">Ruolo</span>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as AppUserRole)}
              className="ui-input mt-1 w-full"
            >
              <option value="user">user</option>
              <option value="admin">admin</option>
            </select>
          </label>
          <button
            type="submit"
            disabled={creating}
            className="ui-btn ui-btn-primary min-h-[44px] self-end disabled:opacity-50"
          >
            {creating ? "Creo…" : "Crea utente"}
          </button>
          {err ? <p role="alert" className="text-[12px] text-[color:var(--hmr-danger)] sm:col-span-2">{err}</p> : null}
        </form>

        <section className="mt-6">
          <h2 className="mb-3 text-[12px] font-medium uppercase tracking-wide text-[color:var(--hmr-muted)]">
            Utenti ({users.length})
          </h2>
          {busy ? (
            <p className="text-sm text-[color:var(--hmr-muted)]">Caricamento…</p>
          ) : (
            <ul className="grid gap-2">
              {users.map((u) => (
                <li
                  key={u.username}
                  className="hmr-panel flex flex-col gap-2 rounded-xl border border-[color:var(--hmr-border)]/80 p-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{u.username}</p>
                    <p className="text-[12px] text-[color:var(--hmr-muted)]">
                      {u.role} · {u.active ? "attivo" : "disabilitato"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void patchUser(u, { role: u.role === "admin" ? "user" : "admin" })}
                      className="ui-btn ui-btn-sm min-h-[44px] flex-1 sm:flex-none"
                    >
                      {u.role === "admin" ? "→ user" : "→ admin"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void patchUser(u, { active: !u.active })}
                      className="ui-btn ui-btn-sm min-h-[44px] flex-1 sm:flex-none"
                    >
                      {u.active ? "Disabilita" : "Abilita"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void resetPassword(u)}
                      className="ui-btn ui-btn-sm min-h-[44px] flex-1 sm:flex-none"
                    >
                      Reset pwd
                    </button>
                    <button
                      type="button"
                      onClick={() => void deleteUser(u)}
                      className="ui-btn ui-btn-sm min-h-[44px] flex-1 border-[color:var(--hmr-danger)]/40 text-[color:var(--hmr-danger)] sm:flex-none"
                    >
                      Elimina
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="mt-6">
          <V2ModerationQueue />
        </section>
        <section className="mt-6">
          <V2CertificationQueue />
        </section>
        {err ? <p role="alert" className="mt-4 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
        {confirmDialog}
      </div>
    </div>
  );
}
