import type { ReportDetails } from "@/lib/field-reports";

/**
 * Coda offline delle segnalazioni. Logica pura (testata) + store IndexedDB (foto come Blob).
 * L'id della voce è anche `client_id` inviato al server: i reinvii sono idempotenti.
 */

export type OutboxPayload = {
  lng: number;
  lat: number;
  kind: string;
  description: string;
  details: ReportDetails | null;
  route_id?: string | null;
};

export type OutboxEntry = {
  id: string;
  created_at: number;
  payload: OutboxPayload;
  photo: Blob | null;
  attempts: number;
  /** Rifiutata dal server in modo definitivo (es. 400): resta visibile finché l'utente non la scarta. */
  failed: boolean;
  last_error: string | null;
};

export interface OutboxStore {
  list(): Promise<OutboxEntry[]>;
  put(entry: OutboxEntry): Promise<void>;
  remove(id: string): Promise<void>;
}

export type SendResult = { kind: "sent" } | { kind: "retry"; error?: string } | { kind: "drop"; error: string };

/** Esito in base allo status HTTP: 2xx inviato; 408/425/429/5xx da ritentare; altri 4xx definitivo. */
export function classifyHttpStatus(status: number, error?: string): SendResult {
  if (status >= 200 && status < 300) return { kind: "sent" };
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return { kind: "retry", error };
  }
  return { kind: "drop", error: error ?? `Errore ${status}` };
}

/** True per errori di rete (fetch rifiuta con TypeError) o dispositivo offline. */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return e instanceof TypeError;
}

export function newOutboxEntry(
  id: string,
  payload: OutboxPayload,
  photo: Blob | null,
  now = Date.now(),
): OutboxEntry {
  return { id, created_at: now, payload, photo, attempts: 0, failed: false, last_error: null };
}

/** Ordine d'invio: dalla più vecchia; le fallite in fondo. */
export function sortOutbox(entries: OutboxEntry[]): OutboxEntry[] {
  return [...entries].sort((a, b) => Number(a.failed) - Number(b.failed) || a.created_at - b.created_at);
}

export function pendingCount(entries: OutboxEntry[]): number {
  return entries.filter((e) => !e.failed).length;
}

/**
 * Invia tutte le voci non fallite. `send` decide l'esito per voce.
 * Su "retry" si interrompe (probabile assenza di rete) per non martellare il server.
 */
export async function flushOutbox(
  store: OutboxStore,
  send: (e: OutboxEntry) => Promise<SendResult>,
): Promise<{ sent: number; failed: number; pending: number }> {
  const entries = sortOutbox(await store.list()).filter((e) => !e.failed);
  let sent = 0;
  let failed = 0;
  let pending = entries.length;
  for (const e of entries) {
    const r = await send(e);
    if (r.kind === "sent") {
      await store.remove(e.id);
      sent++;
      pending--;
    } else if (r.kind === "drop") {
      await store.put({ ...e, attempts: e.attempts + 1, failed: true, last_error: r.error });
      failed++;
      pending--;
    } else {
      await store.put({ ...e, attempts: e.attempts + 1, last_error: r.error ?? e.last_error });
      break;
    }
  }
  return { sent, failed, pending };
}

/** Store in memoria (test e fallback senza IndexedDB). */
export function createMemoryStore(): OutboxStore {
  const m = new Map<string, OutboxEntry>();
  return {
    list: async () => [...m.values()],
    put: async (e) => void m.set(e.id, e),
    remove: async (id) => void m.delete(id),
  };
}

/* ---------------- Browser: IndexedDB + invio ---------------- */

const DB_NAME = "hmr-report-outbox";
const STORE = "entries";

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openIdb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        t.oncomplete = () => db.close();
      }),
  );
}

export function createIdbStore(): OutboxStore | null {
  if (typeof indexedDB === "undefined") return null;
  return {
    list: () => tx("readonly", (s) => s.getAll() as IDBRequest<OutboxEntry[]>),
    put: (e) => tx("readwrite", (s) => s.put(e)).then(() => undefined),
    remove: (id) => tx("readwrite", (s) => s.delete(id)).then(() => undefined),
  };
}

let memoryFallback: OutboxStore | null = null;
function getStore(): OutboxStore {
  return createIdbStore() ?? (memoryFallback ??= createMemoryStore());
}

export function buildReportBody(e: OutboxEntry): { body: FormData | string; headers?: Record<string, string> } {
  const p = e.payload;
  if (e.photo) {
    const fd = new FormData();
    fd.append("lng", String(p.lng));
    fd.append("lat", String(p.lat));
    fd.append("kind", p.kind);
    fd.append("description", p.description);
    if (p.details) fd.append("details", JSON.stringify(p.details));
    if (p.route_id) fd.append("route_id", p.route_id);
    fd.append("client_id", e.id);
    fd.append("file", e.photo, "foto");
    return { body: fd };
  }
  return {
    body: JSON.stringify({ ...p, client_id: e.id }),
    headers: { "Content-Type": "application/json" },
  };
}

/** Invia una voce al server e classifica l'esito. */
export async function sendOutboxEntry(e: OutboxEntry): Promise<SendResult> {
  try {
    const { body, headers } = buildReportBody(e);
    const res = await fetch("/api/v2/reports", { method: "POST", body, headers });
    let error: string | undefined;
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      error = data.error;
    }
    return classifyHttpStatus(res.status, error);
  } catch (err) {
    return { kind: "retry", error: err instanceof Error ? err.message : String(err) };
  }
}

/* Stato osservabile (per banner e sheet) */

const listeners = new Set<() => void>();
let flushing = false;
let snapshot: OutboxEntry[] = [];

function emit() {
  for (const l of listeners) l();
}

export async function refreshOutbox(): Promise<OutboxEntry[]> {
  try {
    snapshot = sortOutbox(await getStore().list());
  } catch {
    snapshot = [];
  }
  emit();
  return snapshot;
}

export function getOutboxSnapshot(): OutboxEntry[] {
  return snapshot;
}

export function subscribeOutbox(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export async function enqueueReport(
  id: string,
  payload: OutboxPayload,
  photo: Blob | null,
): Promise<void> {
  await getStore().put(newOutboxEntry(id, payload, photo));
  await refreshOutbox();
}

export async function discardOutboxEntry(id: string): Promise<void> {
  await getStore().remove(id);
  await refreshOutbox();
}

/** Prova a inviare la coda. Ritorna quante segnalazioni sono state inviate. */
export async function flushOutboxNow(): Promise<number> {
  if (flushing) return 0;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
  flushing = true;
  try {
    const r = await flushOutbox(getStore(), sendOutboxEntry);
    await refreshOutbox();
    return r.sent;
  } catch {
    return 0;
  } finally {
    flushing = false;
  }
}

let started = false;
/** Registra il reinvio automatico (evento `online`, ritorno in primo piano) e prova subito. */
export function startOutboxAutoFlush(onSynced?: (n: number) => void): () => void {
  const run = () => void flushOutboxNow().then((n) => n > 0 && onSynced?.(n));
  void refreshOutbox().then(run);
  if (typeof window === "undefined") return () => undefined;
  const onVisible = () => {
    if (document.visibilityState === "visible") run();
  };
  window.addEventListener("online", run);
  document.addEventListener("visibilitychange", onVisible);
  started = true;
  return () => {
    window.removeEventListener("online", run);
    document.removeEventListener("visibilitychange", onVisible);
    started = false;
  };
}

export function isOutboxAutoFlushStarted(): boolean {
  return started;
}
