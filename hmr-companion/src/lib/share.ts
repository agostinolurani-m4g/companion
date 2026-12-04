export type ShareData = { title?: string; text?: string; url: string };
export type ShareResult = "shared" | "copied" | "cancelled" | "manual";

/** URL assoluto di un path dell'app (usa l'origin corrente; in SSR restituisce il path). */
export function absoluteUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}${path.startsWith("/") ? path : `/${path}`}`;
}

/** Feedback italiano per ogni esito; null = nessun messaggio. */
export function shareFeedback(r: ShareResult): string | null {
  if (r === "copied") return "Link copiato";
  if (r === "manual") return "Copia il link dalla barra degli indirizzi";
  return null;
}

/** Condivide col foglio nativo, altrimenti copia negli appunti, altrimenti "manual". */
export async function shareOrCopy(data: ShareData): Promise<ShareResult> {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  if (nav && typeof nav.share === "function") {
    try {
      await nav.share(data);
      return "shared";
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return "cancelled";
      // altro errore: si prova la clipboard
    }
  }
  if (nav?.clipboard && typeof nav.clipboard.writeText === "function") {
    try {
      await nav.clipboard.writeText(data.url);
      return "copied";
    } catch {
      /* permesso negato */
    }
  }
  return "manual";
}
