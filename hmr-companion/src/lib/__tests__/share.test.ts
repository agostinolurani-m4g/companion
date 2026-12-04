import { afterEach, describe, expect, it, vi } from "vitest";
import { absoluteUrl, shareFeedback, shareOrCopy } from "../share";

const data = { title: "T", url: "https://x.test/a" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shareOrCopy", () => {
  it("usa navigator.share", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    expect(await shareOrCopy(data)).toBe("shared");
    expect(share).toHaveBeenCalledWith(data);
  });

  it("AbortError non è un errore", async () => {
    const err = Object.assign(new Error("x"), { name: "AbortError" });
    vi.stubGlobal("navigator", { share: vi.fn().mockRejectedValue(err), clipboard: { writeText: vi.fn() } });
    expect(await shareOrCopy(data)).toBe("cancelled");
  });

  it("senza share copia negli appunti", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareOrCopy(data)).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(data.url);
  });

  it("senza nulla restituisce manual", async () => {
    vi.stubGlobal("navigator", {});
    expect(await shareOrCopy(data)).toBe("manual");
  });

  it("clipboard che fallisce -> manual", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) } });
    expect(await shareOrCopy(data)).toBe("manual");
  });
});

describe("absoluteUrl / feedback", () => {
  it("usa window.location.origin", () => {
    vi.stubGlobal("window", { location: { origin: "https://app.test" } });
    expect(absoluteUrl("/v2/plan?route=1")).toBe("https://app.test/v2/plan?route=1");
    expect(absoluteUrl("https://o.test/z")).toBe("https://o.test/z");
  });
  it("messaggi", () => {
    expect(shareFeedback("copied")).toBe("Link copiato");
    expect(shareFeedback("cancelled")).toBeNull();
  });
});
