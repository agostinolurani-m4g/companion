/** Voto su una segnalazione dalla scheda: lancia un Error con il messaggio del server, che la scheda mostra. */
export async function voteOnReport(id: string, action: "confirm" | "resolve"): Promise<void> {
  const res = await fetch(`/api/v2/reports/${encodeURIComponent(id)}/${action}`, { method: "POST" });
  if (res.ok) return;
  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  throw new Error(data?.error || (res.status === 429 ? "Troppe richieste, riprova tra poco" : "Operazione non riuscita"));
}
