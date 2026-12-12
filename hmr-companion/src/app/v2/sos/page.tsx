import type { Metadata } from "next";
import Link from "next/link";
import V2SosLive from "@/components/v2/V2SosLive";
import V2SosStatic, { V2SosCallButton, V2SosStaticNumbers } from "@/components/v2/V2SosStatic";
import { getCurrentSessionEmail, isV2BetaUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "SOS · emergenza" };

/**
 * Pagina SOS: PUBBLICA. Un'emergenza non va mai dietro il login.
 * Il contenuto statico è renderizzato sul server; con una sessione valida si abilitano contatti e allerta in app.
 */
export default async function SosPage() {
  const email = await getCurrentSessionEmail();
  const loggedIn = !!email && isV2BetaUser(email);
  return (
    <div className="v2-page">
      <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-4 lg:pt-8">
        <V2SosCallButton />
        <p className="mt-2 text-[13px] text-[color:var(--hmr-muted)]">
          Il 112 è sempre l&apos;azione principale: l&apos;app non chiama i soccorsi al posto tuo. Se puoi, chiama e leggi le coordinate qui sotto all&apos;operatore.
        </p>
        <Link
          href="/v2/aiuto"
          className="ui-card mt-3 flex min-h-[44px] items-center justify-between gap-3 px-4 py-3 text-[14px] font-semibold text-[color:var(--hmr-accent)]"
        >
          <span>Aiuto qui: ospedale, farmacia, defibrillatore, riparo, stazione più vicini</span>
          <span aria-hidden>→</span>
        </Link>
        <div className="mt-4 grid gap-3">
          <V2SosLive loggedIn={loggedIn} />
          <V2SosStaticNumbers />
          <V2SosStatic />
        </div>
      </div>
    </div>
  );
}
