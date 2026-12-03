import { describe, expect, it } from "vitest";
import {
  buildNavRoute,
  computeProgress,
  destination,
  extractManeuvers,
  extractNotices,
  formatDistM,
  gainLossBetween,
  OffRouteDetector,
  pointAt,
  RouteSnapper,
  VoiceScheduler,
  voiceThresholds,
  type LngLat,
} from "@/lib/nav";

const ORIGIN: LngLat = [9.9, 46.45];

/** Costruisce un percorso da tratti [azimut, lunghezza m], con punti ogni `step` m. */
function legs(spec: [number, number][], step = 10): LngLat[] {
  const pts: LngLat[] = [ORIGIN];
  let cur = ORIGIN;
  for (const [brg, len] of spec) {
    const n = Math.max(1, Math.round(len / step));
    for (let i = 0; i < n; i++) {
      cur = destination(cur, brg, len / n);
      pts.push(cur);
    }
  }
  return pts;
}

describe("maneuvers", () => {
  it("rileva svolta a destra di 90 gradi", () => {
    const r = buildNavRoute(legs([[0, 500], [90, 500]]));
    const m = extractManeuvers(r).filter((x) => x.kind !== "arrive");
    expect(m).toHaveLength(1);
    expect(m[0].kind).toBe("turn");
    expect(m[0].dir).toBe("right");
    expect(m[0].distM).toBeGreaterThan(480);
    expect(m[0].distM).toBeLessThan(520);
  });

  it("rileva svolta a sinistra e svolta leggera", () => {
    const left = extractManeuvers(buildNavRoute(legs([[0, 400], [270, 400]]))).find((x) => x.kind !== "arrive");
    expect(left?.dir).toBe("left");
    const slight = extractManeuvers(buildNavRoute(legs([[0, 400], [40, 400]]))).find((x) => x.kind !== "arrive");
    expect(slight?.kind).toBe("slight");
    expect(slight?.dir).toBe("right");
  });

  it("svolta stretta e inversione", () => {
    const sharp = extractManeuvers(buildNavRoute(legs([[0, 400], [145, 400]]))).find((x) => x.kind !== "arrive");
    expect(sharp?.kind).toBe("sharp");
    const u = extractManeuvers(buildNavRoute(legs([[0, 400], [180, 400]]))).find((x) => x.kind !== "arrive");
    expect(u?.kind).toBe("uturn");
  });

  it("ignora curve dolci e rumore GPS", () => {
    // arco di 90 gradi su 400 m di raggio
    const arc: [number, number][] = [];
    for (let i = 0; i < 60; i++) arc.push([(i * 1.5) % 360, 10.5]);
    const gentle = extractManeuvers(buildNavRoute(legs(arc)));
    expect(gentle.filter((x) => x.kind !== "arrive" && x.kind !== "straight")).toHaveLength(0);

    // zig-zag di +-1.5 m ogni 5 m
    const pts = legs([[0, 1000]], 5).map((p, i) => destination(p, 90, i % 2 ? 1.5 : -1.5));
    const noisy = extractManeuvers(buildNavRoute(pts));
    expect(noisy.filter((x) => x.kind !== "arrive" && x.kind !== "straight")).toHaveLength(0);
  });

  it("fonde curve consecutive in una sola manovra", () => {
    // due curve da 45 gradi a 20 m di distanza
    const m = extractManeuvers(buildNavRoute(legs([[0, 400], [45, 20], [90, 400]]))).filter((x) => x.kind !== "arrive");
    expect(m).toHaveLength(1);
    expect(m[0].kind).toBe("turn");
  });

  it("aggiunge 'prosegui dritto' sui lunghi rettilinei e l'arrivo", () => {
    const m = extractManeuvers(buildNavRoute(legs([[0, 5000]], 25)));
    const straights = m.filter((x) => x.kind === "straight");
    expect(straights.length).toBeGreaterThanOrEqual(2);
    expect(m[m.length - 1].kind).toBe("arrive");
    expect(formatDistM(2100)).toBe("2,1 km");
  });

  it("annuncia salite significative dal profilo", () => {
    const coords = legs([[0, 6000]], 25);
    const r0 = buildNavRoute(coords);
    const n = 241;
    const distanceKm = Array.from({ length: n }, (_, i) => (i / (n - 1)) * (r0.totalM / 1000));
    // piano 0-2 km, salita 350 m su 2,1 km, poi piano
    const elevationM = distanceKm.map((k) => (k < 2 ? 1000 : k < 4.1 ? 1000 + ((k - 2) / 2.1) * 350 : 1350));
    const r = buildNavRoute(coords, { distanceKm, elevationM });
    const notices = extractNotices(r);
    expect(notices).toHaveLength(1);
    expect(notices[0].kind).toBe("climb");
    expect(notices[0].deltaM).toBeGreaterThan(300);
    expect(notices[0].lengthM).toBeGreaterThan(1900);
    const gl = gainLossBetween(r, 0, r.totalM)!;
    expect(gl.gain).toBeGreaterThan(330);
    expect(gl.gain).toBeLessThan(380);
  });
});

describe("snap", () => {
  const route = buildNavRoute(legs([[0, 1000], [90, 1000]]));

  it("aggancia al segmento piu' vicino con progresso monotono", () => {
    const s = new RouteSnapper(route);
    let last = -1;
    for (let m = 0; m <= 1900; m += 20) {
      const p = pointAt(route, m);
      const noisy = destination([p.lng, p.lat], 90, 6);
      const r = s.snap({ lng: noisy[0], lat: noisy[1], acc: 8, t: m * 1000 })!;
      expect(r.alongM).toBeGreaterThanOrEqual(last - 1e-6);
      expect(Math.abs(r.alongM - m)).toBeLessThan(25);
      expect(r.offM).toBeLessThan(10);
      last = r.alongM;
    }
  });

  it("distingue andata e ritorno sullo stesso tratto", () => {
    const oab = buildNavRoute(legs([[0, 600], [180, 600]]));
    const s = new RouteSnapper(oab);
    for (let m = 0; m <= 600; m += 25) {
      const p = pointAt(oab, m);
      s.snap({ lng: p.lng, lat: p.lat, acc: 5, heading: 0, speed: 1.5, t: m });
    }
    // sul ritorno, a 300 m dalla partenza, il progresso deve essere ~900 e non ~300
    for (let m = 650; m <= 900; m += 25) {
      const p = pointAt(oab, m);
      const r = s.snap({ lng: p.lng, lat: p.lat, acc: 5, heading: 180, speed: 1.5, t: m })!;
      expect(r.alongM).toBeGreaterThan(m - 30);
    }
  });

  it("recupera su un anello che si incrocia grazie alla continuita'", () => {
    // otto: nord 500, est 500, sud 500+, ovest 500 ripassando dal punto di partenza
    const loop = buildNavRoute(legs([[0, 500], [90, 500], [180, 500], [270, 500], [0, 300]]));
    const s = new RouteSnapper(loop);
    let along = 0;
    for (let m = 0; m <= loop.totalM; m += 20) {
      const p = pointAt(loop, m);
      const r = s.snap({ lng: p.lng, lat: p.lat, acc: 5, heading: p.heading, speed: 1.5, t: m })!;
      along = r.alongM;
      expect(Math.abs(along - m)).toBeLessThan(40);
    }
    expect(along).toBeGreaterThan(loop.totalM - 40);
  });

  it("salto lontano: ricerca globale con direzione", () => {
    const s = new RouteSnapper(route);
    s.snap({ lng: route.coords[0][0], lat: route.coords[0][1], acc: 5, t: 0 });
    const p = pointAt(route, 1500);
    const r = s.snap({ lng: p.lng, lat: p.lat, acc: 5, heading: 90, speed: 2, t: 1 })!;
    expect(Math.abs(r.alongM - 1500)).toBeLessThan(20);
  });
});

describe("progress", () => {
  it("calcola resto, manovra successiva ed ETA", () => {
    const r = buildNavRoute(legs([[0, 1000], [90, 1000]]));
    const man = extractManeuvers(r);
    const p = computeProgress(r, man, 700, "hike", 1_000_000);
    expect(p.remainingM).toBeCloseTo(r.totalM - 700, 0);
    expect(p.next?.kind).toBe("turn");
    expect(p.toNextM).toBeGreaterThan(250);
    expect(p.toNextM).toBeLessThan(350);
    expect(p.nextNext?.kind).toBe("arrive");
    expect(p.etaMs).toBeGreaterThan(1_000_000);
    expect(p.remainingGainM).toBeNull();
  });
});

describe("off-route", () => {
  it("segnala dopo 10 s oltre soglia e il rientro", () => {
    const d = new OffRouteDetector();
    expect(d.update(0, 60, 10)).toBeNull();
    expect(d.update(5000, 60, 10)).toBeNull();
    expect(d.update(10_500, 60, 10)).toBe("off");
    expect(d.update(11_000, 5, 10)).toBeNull();
    expect(d.update(14_500, 5, 10)).toBe("back");
  });

  it("un picco breve o una posizione imprecisa non fanno scattare l'allarme", () => {
    const d = new OffRouteDetector();
    d.update(0, 80, 10);
    d.update(4000, 10, 10);
    expect(d.update(12_000, 80, 10)).toBeNull();
    const d2 = new OffRouteDetector();
    d2.update(0, 90, 150);
    expect(d2.update(20_000, 90, 150)).toBeNull();
    // soglia allargata dalla precisione: 50 m con acc 60 (soglia 90) e' ancora sul percorso
    const d3 = new OffRouteDetector();
    d3.update(0, 50, 60);
    expect(d3.update(20_000, 50, 60)).toBeNull();
  });
});

describe("voce", () => {
  const r = buildNavRoute(legs([[0, 1000], [90, 1000]]));
  const man = extractManeuvers(r);
  const turn = man.find((m) => m.kind === "turn")!;

  it("annuncia a ~400, ~120 m e 'ora', senza ripetere", () => {
    const v = new VoiceScheduler();
    const said: string[] = [];
    for (let a = 0; a <= turn.distM + 5; a += 10) {
      const u = v.update(a, 2, "hike", man, []);
      if (u) said.push(u.text);
      const again = v.update(a, 2, "hike", man, []);
      expect(again).toBeNull();
    }
    expect(said).toHaveLength(3);
    expect(said[0]).toMatch(/^Tra \d+ metri, svolta a destra/);
    expect(said[2]).toBe("Ora, svolta a destra");
  });

  it("scala le soglie con la velocita'", () => {
    expect(voiceThresholds("road", 14).far).toBeGreaterThan(voiceThresholds("road", 4).far);
    expect(voiceThresholds("hike", 2)).toEqual({ far: 400, near: 120, now: 25 });
  });

  it("saltando uno stadio dice solo il piu' urgente", () => {
    const v = new VoiceScheduler();
    const u = v.update(turn.distM - 100, 2, "hike", man, []);
    expect(u?.key.endsWith(":near")).toBe(true);
    expect(v.update(turn.distM - 300, 2, "hike", man, [])).toBeNull();
  });
});
