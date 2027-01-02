/** App apribile senza rete: la salva il service worker (public/sw.js), qui gli si dice quando farlo. */

/** Scarica o aggiorna l'app sul telefono. `path` è la pagina aperta: si ritrova anche senza rete. */
export function keepAppOffline(path: string, user: string): void {
  if (typeof navigator === "undefined" || !navigator.onLine) return;
  void navigator.serviceWorker?.ready
    .then((reg) => reg.active?.postMessage({ type: "KEEP_APP_OFFLINE", path, user }))
    .catch(() => {});
}

/** Uscita dall'account: toglie dal telefono pagine e dati personali. Non blocca mai l'uscita. */
export async function forgetSavedAccount(): Promise<void> {
  const worker = typeof navigator === "undefined" ? null : navigator.serviceWorker?.controller;
  if (!worker) return;
  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    setTimeout(resolve, 2000);
    worker.postMessage({ type: "FORGET_ACCOUNT" }, [channel.port2]);
  });
}
