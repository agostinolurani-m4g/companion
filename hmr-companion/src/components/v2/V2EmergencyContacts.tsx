"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchJson } from "@/lib/fetch-json";
import { readCachedContacts, writeCachedContacts, type CachedContact } from "@/lib/emergency";
import Icon from "@/components/v2/ui/Icon";

const MAX = 5;

type Props = {
  /** Chiamato a ogni cambio della lista (per mostrare i pulsanti di invio). */
  onChange?: (contacts: CachedContact[]) => void;
  /** Titolo/descrizione compatti (uso dentro la pagina SOS). */
  compact?: boolean;
};

export default function V2EmergencyContacts({ onChange, compact = false }: Props) {
  const [contacts, setContacts] = useState<CachedContact[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [authOk, setAuthOk] = useState(true);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [appUser, setAppUser] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback(
    (list: CachedContact[]) => {
      setContacts(list);
      writeCachedContacts(list);
      onChange?.(list);
    },
    [onChange],
  );

  useEffect(() => {
    let alive = true;
    const cached = readCachedContacts();
    if (cached.length) {
      setContacts(cached);
      onChange?.(cached);
    }
    fetchJson<{ contacts: CachedContact[] }>("/api/v2/safety/contacts", { cache: "no-store" })
      .then((d) => {
        if (alive) apply(d.contacts);
      })
      .catch(() => {
        if (alive) setAuthOk(false);
      })
      .finally(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const d = await fetchJson<{ contact: CachedContact }>("/api/v2/safety/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, phone, email, app_username: appUser }),
      });
      apply([...contacts, d.contact]);
      setName("");
      setPhone("");
      setEmail("");
      setAppUser("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Errore");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await fetchJson(`/api/v2/safety/contacts?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      apply(contacts.filter((c) => c.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Errore");
    }
  };

  const input = "ui-input !min-h-[44px] w-full !text-[16px]";

  return (
    <section className="ui-card p-4" aria-labelledby="emergency-contacts-title">
      <h2 id="emergency-contacts-title" className="text-[15px] font-semibold">
        Contatti di emergenza
      </h2>
      {!compact ? (
        <p className="mt-1 text-[13px] text-[color:var(--hmr-muted)]">
          Fino a {MAX} persone da avvisare in caso di SOS. Li vedi solo tu. Il telefono serve per l&apos;SMS dal tuo dispositivo; l&apos;utente
          dell&apos;app riceve una notifica.
        </p>
      ) : null}

      {!authOk && !contacts.length && loaded ? (
        <p className="mt-3 text-[13px] text-[color:var(--hmr-muted)]">Accedi per salvare i contatti di emergenza.</p>
      ) : null}

      {contacts.length ? (
        <ul className="mt-3 grid gap-2">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-center gap-3 rounded-lg border border-[color:var(--hmr-border)] px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold">{c.name}</p>
                <p className="truncate text-[13px] text-[color:var(--hmr-muted)]">
                  {[c.phone, c.app_username ? `@${c.app_username}` : null, c.email].filter(Boolean).join(" · ")}
                </p>
              </div>
              {authOk ? (
                <button
                  type="button"
                  onClick={() => void remove(c.id)}
                  className="ui-icon-btn text-[color:var(--hmr-muted)]"
                  aria-label={`Elimina ${c.name}`}
                >
                  <Icon name="trash" size={17} />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : loaded && authOk ? (
        <p className="mt-3 text-[13px] text-[color:var(--hmr-muted)]">Nessun contatto salvato.</p>
      ) : null}

      {authOk && contacts.length < MAX ? (
        <form onSubmit={(e) => void add(e)} className="mt-4 grid gap-2 sm:grid-cols-2">
          <label className="grid gap-1 text-[13px] font-medium text-[color:var(--hmr-muted)]">
            Nome
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoComplete="off" enterKeyHint="next" />
          </label>
          <label className="grid gap-1 text-[13px] font-medium text-[color:var(--hmr-muted)]">
            Telefono
            <input
              className={input}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              type="tel"
              inputMode="tel"
              enterKeyHint="next"
              placeholder="+39 333 1234567"
              maxLength={30}
              autoComplete="off"
            />
          </label>
          <label className="grid gap-1 text-[13px] font-medium text-[color:var(--hmr-muted)]">
            Utente dell&apos;app (facoltativo)
            <input className={input} value={appUser} onChange={(e) => setAppUser(e.target.value)} maxLength={60} autoComplete="off" autoCapitalize="none" />
          </label>
          <label className="grid gap-1 text-[13px] font-medium text-[color:var(--hmr-muted)]">
            Email (facoltativo)
            <input className={input} value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" enterKeyHint="done" maxLength={200} autoComplete="off" />
          </label>
          <div className="grid gap-2 sm:col-span-2">
            {error ? (
              <p className="text-[13px] text-[color:var(--hmr-danger)]" role="alert">
                {error}
              </p>
            ) : null}
            <button type="submit" className="ui-btn ui-btn-primary !min-h-[48px] w-full" disabled={busy}>
              {busy ? "Salvo…" : "Aggiungi contatto"}
            </button>
          </div>
        </form>
      ) : contacts.length >= MAX ? (
        <p className="mt-3 text-[13px] text-[color:var(--hmr-muted)]">Hai raggiunto il massimo di {MAX} contatti.</p>
      ) : null}
    </section>
  );
}
