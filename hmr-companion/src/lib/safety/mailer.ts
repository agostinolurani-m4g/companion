/**
 * Invio email via Resend (API HTTP). Se `RESEND_API_KEY` manca l'invio viene saltato senza errori.
 * Stessa configurazione del login via email (README): RESEND_API_KEY, HMR_AUTH_FROM_EMAIL.
 */

export type MailResult = { ok: boolean; skipped?: boolean; error?: string };

export function isMailerConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export async function sendEmail(
  msg: { to: string; subject: string; text: string },
  fetchImpl: typeof fetch = fetch,
): Promise<MailResult> {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return { ok: false, skipped: true };
  const from = process.env.HMR_AUTH_FROM_EMAIL?.trim() || "HMR Companion <onboarding@resend.dev>";
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { ok: false, error: `Resend ${res.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "errore di rete" };
  }
}
