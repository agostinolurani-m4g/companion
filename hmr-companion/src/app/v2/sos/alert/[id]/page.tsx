import Link from "next/link";
import V2SosAlertDetail from "@/components/v2/V2SosAlertDetail";
import { V2SosCallButton } from "@/components/v2/V2SosStatic";
import { getCurrentSessionEmail, isV2BetaUser } from "@/lib/auth";
import { getSosAlertFor } from "@/lib/safety/sos";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export default async function SosAlertPage({ params }: Props) {
  const { id } = await params;
  const email = await getCurrentSessionEmail();
  const alert = email && isV2BetaUser(email) ? getSosAlertFor(email, id.slice(0, 80)) : null;
  return (
    <div className="v2-page">
      <div className="mx-auto w-full max-w-3xl px-4 pb-10 pt-4 lg:pt-8">
        {alert ? (
          <V2SosAlertDetail initial={alert} />
        ) : (
          <div className="grid gap-3">
            <V2SosCallButton />
            <div className="ui-card p-4">
              <h1 className="text-[18px] font-bold">Allerta non disponibile</h1>
              <p className="mt-1 text-[14px] text-[color:var(--hmr-muted)]">
                {email
                  ? "L'allerta non esiste o non sei tra i destinatari."
                  : "Accedi con il tuo account per vedere l'allerta. Se è un'emergenza, chiama subito il 112."}
              </p>
              <div className="mt-3 flex gap-2">
                {!email ? (
                  <Link href="/" className="ui-btn ui-btn-primary !min-h-[44px]">
                    Accedi
                  </Link>
                ) : null}
                <Link href="/v2/sos" className="ui-btn !min-h-[44px]">
                  Pagina SOS
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
