import { AML_NOTE, CALL_SCRIPT, EMERGENCY_NUMBERS, RESCUE_SIGNALS, SOS_PHONE_TIPS, WHERE_ARE_U } from "@/lib/content/safety";

/**
 * Contenuto statico della pagina SOS: server component, nessun JavaScript lato client.
 * Resta leggibile anche se il JS non parte o la pagina viene servita dalla cache offline.
 */

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="ui-card p-4">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      <div className="mt-2 text-[13.5px]">{children}</div>
    </section>
  );
}

export function V2SosCallButton() {
  return (
    <a
      href="tel:112"
      className="flex min-h-[72px] w-full items-center justify-center gap-3 rounded-xl bg-[color:var(--hmr-danger)] px-4 text-[26px] font-extrabold tracking-tight text-white shadow-lg active:opacity-90 active:scale-[0.99]"
      style={{ background: "#c62828" }}
    >
      <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z" />
      </svg>
      Chiama 112
    </a>
  );
}

export function V2SosStaticNumbers() {
  return (
    <Block title="Numeri utili">
      <ul className="grid gap-1 sm:grid-cols-2">
        {EMERGENCY_NUMBERS.map((n) => (
          <li key={`${n.number}-${n.where}`} className="flex items-center gap-2.5">
            <a href={`tel:${n.number}`} className="inline-flex min-h-[44px] min-w-[56px] items-center font-mono text-[18px] font-bold text-[color:var(--hmr-accent)]">
              {n.number}
            </a>
            <span className="min-w-0">
              <span className="font-medium">{n.label}</span>
              <span className="text-[color:var(--hmr-muted)]"> · {n.where}</span>
            </span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

export default function V2SosStatic() {
  return (
    <div className="grid gap-3">
      <Block title="Cosa dire all'operatore">
        <ol className="grid gap-2">
          {CALL_SCRIPT.map((c, i) => (
            <li key={c.title} className="flex gap-2.5">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color:var(--hmr-accent-dim)] text-[11px] font-bold text-[color:var(--hmr-accent)]">
                {i + 1}
              </span>
              <span>
                <b>{c.title}.</b> <span className="text-[color:var(--hmr-muted)]">{c.detail}</span>
              </span>
            </li>
          ))}
        </ol>
      </Block>

      <Block title="Segnali di soccorso">
        <ul className="grid gap-2">
          {RESCUE_SIGNALS.map((s) => (
            <li key={s.title}>
              <b>{s.title}.</b> <span className="text-[color:var(--hmr-muted)]">{s.detail}</span>
            </li>
          ))}
        </ul>
      </Block>

      <Block title="Senza campo o con poca batteria">
        <ul className="list-disc space-y-1.5 pl-5 text-[color:var(--hmr-muted)]">
          {SOS_PHONE_TIPS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </Block>

      <Block title="Prima di partire: Where ARE U e AML">
        <p>
          <b>{WHERE_ARE_U.title}.</b> <span className="text-[color:var(--hmr-muted)]">{WHERE_ARE_U.detail}</span>
        </p>
        <p className="mt-2 flex flex-wrap gap-2">
          <a href={WHERE_ARE_U.appStoreUrl} target="_blank" rel="noreferrer" className="ui-btn !min-h-[44px]">
            App Store (iPhone)
          </a>
          <a href={WHERE_ARE_U.playStoreSearchUrl} target="_blank" rel="noreferrer" className="ui-btn !min-h-[44px]">
            Cerca su Play Store (Android)
          </a>
        </p>
        <p className="mt-3 text-[color:var(--hmr-muted)]">{AML_NOTE}</p>
      </Block>
    </div>
  );
}
