import { describe, expect, it } from "vitest";
import {
  classifyHttpStatus,
  createMemoryStore,
  flushOutbox,
  newOutboxEntry,
  pendingCount,
  sortOutbox,
  type SendResult,
} from "./report-outbox";

const payload = { lng: 11, lat: 46, kind: "avalanche", description: "", details: null };

describe("classifyHttpStatus", () => {
  it("classifica gli esiti", () => {
    expect(classifyHttpStatus(201).kind).toBe("sent");
    expect(classifyHttpStatus(200).kind).toBe("sent");
    expect(classifyHttpStatus(503).kind).toBe("retry");
    expect(classifyHttpStatus(429).kind).toBe("retry");
    expect(classifyHttpStatus(400, "no").kind).toBe("drop");
    expect(classifyHttpStatus(403).kind).toBe("drop");
  });
});

describe("flushOutbox", () => {
  it("invia in ordine e svuota la coda", async () => {
    const store = createMemoryStore();
    await store.put(newOutboxEntry("b", payload, null, 2000));
    await store.put(newOutboxEntry("a", payload, null, 1000));
    const order: string[] = [];
    const r = await flushOutbox(store, async (e) => {
      order.push(e.id);
      return { kind: "sent" };
    });
    expect(order).toEqual(["a", "b"]);
    expect(r).toEqual({ sent: 2, failed: 0, pending: 0 });
    expect(await store.list()).toHaveLength(0);
  });

  it("si ferma al primo retry e conserva le voci", async () => {
    const store = createMemoryStore();
    await store.put(newOutboxEntry("a", payload, null, 1));
    await store.put(newOutboxEntry("b", payload, null, 2));
    let calls = 0;
    const r = await flushOutbox(store, async (): Promise<SendResult> => {
      calls++;
      return { kind: "retry", error: "offline" };
    });
    expect(calls).toBe(1);
    expect(r.pending).toBe(2);
    const left = await store.list();
    expect(left).toHaveLength(2);
    expect(left.find((e) => e.id === "a")?.attempts).toBe(1);
  });

  it("marca come fallite le voci rifiutate e non le ritenta", async () => {
    const store = createMemoryStore();
    await store.put(newOutboxEntry("a", payload, null, 1));
    await flushOutbox(store, async () => ({ kind: "drop", error: "Posizione non valida" }));
    const [e] = await store.list();
    expect(e.failed).toBe(true);
    expect(e.last_error).toBe("Posizione non valida");
    let calls = 0;
    await flushOutbox(store, async () => {
      calls++;
      return { kind: "sent" };
    });
    expect(calls).toBe(0);
  });
});

describe("sortOutbox / pendingCount", () => {
  it("mette le fallite in fondo", () => {
    const a = { ...newOutboxEntry("a", payload, null, 1), failed: true };
    const b = newOutboxEntry("b", payload, null, 2);
    expect(sortOutbox([a, b]).map((e) => e.id)).toEqual(["b", "a"]);
    expect(pendingCount([a, b])).toBe(1);
  });
});
