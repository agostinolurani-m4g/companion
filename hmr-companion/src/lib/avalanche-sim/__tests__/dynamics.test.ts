import { describe, expect, it } from "vitest";
import { alphaBeta, DYNAMICS_PARAMS, paramsFor, runPCM, runVoellmy, travelAngle, type Profile } from "../dynamics";

const G = 9.81;
const DEG = Math.PI / 180;

/** Profilo a pendenza costante (gradi) con punti ogni `step` m orizzontali. */
function plane(deg: number, length: number, step = 10, z0 = 3000): Profile {
  const n = Math.round(length / step) + 1;
  const s = new Float64Array(n);
  const z = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    s[i] = i * step;
    z[i] = z0 - s[i] * Math.tan(deg * DEG);
  }
  return { s, z };
}

describe("PCM", () => {
  it("pendenza costante: velocità terminale sqrt(a·M/D)", () => {
    const mu = 0.2;
    const md = 200;
    const r = runPCM(plane(30, 3000), { mu, md });
    const a = G * (Math.sin(30 * DEG) - mu * Math.cos(30 * DEG));
    const vt = Math.sqrt(a * md);
    expect(r.stopped).toBe(false);
    expect(r.v[r.v.length - 1]).toBeCloseTo(vt, 1);
    expect(r.vMax).toBeCloseTo(vt, 1);
    expect(r.pressureKPa[r.v.length - 1]).toBeCloseTo((300 * vt * vt) / 1000, 0);
  });

  it("pendenza sotto atan(mu) da fermo: nessun moto", () => {
    const r = runPCM(plane(10, 500), { mu: 0.3, md: 200 });
    expect(r.stopped).toBe(true);
    expect(r.runoutS).toBe(0);
    expect(Math.max(...r.v)).toBe(0);
  });

  it("ripido poi piano: si ferma alla distanza analitica", () => {
    const mu = 0.3;
    const md = 300;
    const th = 30 * DEG;
    const L1 = 500 / Math.cos(th);
    const a1 = G * (Math.sin(th) - mu * Math.cos(th));
    const E = Math.exp((-2 * L1) / md);
    const v2end = a1 * md * (1 - E);
    const v2in = v2end * Math.cos(th) ** 2;
    const a2 = -mu * G;
    const x = (md / 2) * Math.log(1 + v2in / (-a2 * md));
    const s = [0, 500, 4500];
    const z = [1000, 1000 - 500 * Math.tan(th), 1000 - 500 * Math.tan(th)];
    const r = runPCM({ s, z }, { mu, md });
    expect(r.stopped).toBe(true);
    expect(r.runoutS).toBeCloseTo(500 + x, 3);
    expect(r.v[2]).toBe(0);
    expect(r.v[1]).toBeCloseTo(Math.sqrt(v2end), 3);
  });

  it("limite senza attrito: v² = 2·g·dislivello", () => {
    const p = plane(35, 400, 5);
    const r = runPCM(p, { mu: 0, md: 1e9 });
    const drop = p.z[0] - p.z[p.z.length - 1];
    const v = r.v[r.v.length - 1];
    expect((v * v) / (2 * G * drop)).toBeCloseTo(1, 3);
  });

  it("Voellmy = PCM con M/D = xi·h/g", () => {
    const p = plane(32, 1500);
    const a = runVoellmy(p, { mu: 0.25, xi: 1500, h: 1.2 });
    const b = runPCM(p, { mu: 0.25, md: (1500 * 1.2) / G });
    expect(a.vMax).toBeCloseTo(b.vMax, 6);
  });
});

describe("parametri", () => {
  it("quattro classi con attrito decrescente e canale più scorrevole", () => {
    expect(DYNAMICS_PARAMS[1].mu).toBeGreaterThan(DYNAMICS_PARAMS[4].mu);
    expect(paramsFor(3, true).mu).toBeGreaterThan(paramsFor(3, false).mu);
    expect(paramsFor(3, true).h).toBeGreaterThan(paramsFor(3, false).h);
  });
});

describe("alpha-beta", () => {
  // profilo parabolico z = 0.0002·(2000 - s)²: pendenza locale = 0.0004·(2000 - s), esatta con differenza centrata
  const k = 0.0002;
  const s: number[] = [];
  const z: number[] = [];
  for (let x = 0; x <= 2000; x += 5) {
    s.push(x);
    z.push(k * (2000 - x) ** 2);
  }
  const p = { s, z };

  it("beta e distanza d'arresto coincidono con il calcolo a mano", () => {
    const betaS = 2000 - Math.tan(10 * DEG) / (2 * k);
    const zb = k * (2000 - betaS) ** 2;
    const beta = Math.atan((k * 2000 * 2000 - zb) / betaS) / DEG;
    const alpha = 0.96 * beta - 1.4;
    const r = alphaBeta(p);
    expect(r.betaS).toBeCloseTo(betaS, 0);
    expect(r.betaDeg).toBeCloseTo(beta, 1);
    expect(r.alphaDeg).toBeCloseTo(alpha, 1);
    const runout = (a: number) => {
      const t = Math.tan(a * DEG);
      const c = k * 2000 * 2000 - 2000 * t; // z0 - 2000·t
      const disc = t * t + 4 * k * c;
      const u = (t - Math.sqrt(disc)) / (2 * k);
      return 2000 - u;
    };
    expect(r.runoutS!).toBeCloseTo(runout(alpha), 0);
    // con α-1SD la retta resta sopra il terreno fino a fine profilo: si ritorna la fine
    expect(r.runoutSMinus1SD!).toBeCloseTo(Math.min(2000, runout(alpha - 2.3)), 0);
    expect(r.runoutSMinus1SD!).toBeGreaterThan(r.runoutS!);
    expect(travelAngle(p, r.runoutS!)).toBeCloseTo(alpha, 1);
  });

  it("senza tratto sotto 10° il punto beta non esiste", () => {
    expect(alphaBeta(plane(30, 800)).betaDeg).toBeNull();
  });
});
