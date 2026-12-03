import { hash2 } from "@/lib/map/scatter";

/**
 * Mesh low-poly normalizzate (xy = raggio chioma 1, z = altezza 0..1). Vertice: pos(3) normale(3) part(1).
 * part = classe + occlusione ambientale: floor(part) 0 = chioma, 1 = tronco, 2 = roccia; fract(part) = AO 0..0.99
 * (per le chiome: bordo basso del piano scuro, vertice alto chiaro; letto dallo shader anche dall'alto).
 * Triangoli non indicizzati, normali gia' calcolate.
 */
export const MESH_STRIDE = 7;

export type MeshData = { data: Float32Array; vertices: number };

class Builder {
  v: number[] = [];
  tri(a: number[], b: number[], c: number[], na: number[], nb: number[], nc: number[], part: number | number[]): void {
    const p = typeof part === "number" ? [part, part, part] : part;
    this.v.push(...a, ...na, p[0], ...b, ...nb, p[1], ...c, ...nc, p[2]);
  }
  done(): MeshData {
    return { data: new Float32Array(this.v), vertices: this.v.length / MESH_STRIDE };
  }
}

function norm(x: number, y: number, z: number): number[] {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function prism(b: Builder, sides: number, r: number, z0: number, z1: number, taper = 1): void {
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const p0 = [Math.cos(a0) * r, Math.sin(a0) * r, z0];
    const p1 = [Math.cos(a1) * r, Math.sin(a1) * r, z0];
    const q0 = [Math.cos(a0) * r * taper, Math.sin(a0) * r * taper, z1];
    const q1 = [Math.cos(a1) * r * taper, Math.sin(a1) * r * taper, z1];
    const n0 = [Math.cos(a0), Math.sin(a0), 0];
    const n1 = [Math.cos(a1), Math.sin(a1), 0];
    b.tri(p0, p1, q1, n0, n1, n1, 1.5);
    b.tri(p0, q1, q0, n0, n1, n0, 1.5);
  }
}

export function buildConifer(lod: 0 | 1): MeshData {
  const b = new Builder();
  const tiers = lod === 0 ? 5 : 3;
  const seg = lod === 0 ? 12 : 6;
  if (lod === 0) prism(b, 4, 0.07, 0, 0.3);
  for (let t = 0; t < tiers; t++) {
    const f = t / (tiers - 1);
    const baseZ = 0.1 + 0.5 * f;
    const topZ = baseZ + (lod === 0 ? 0.36 : 0.4);
    const r = 1 - 0.66 * f;
    const apex = [0, 0, topZ];
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2 + t * 0.55;
      const a1 = ((i + 1) / seg) * Math.PI * 2 + t * 0.55;
      // bordo irregolare (rami): il raggio oscilla per vertice, con rametti alternati lunghi/corti
      const alt0 = lod === 0 && i % 2 === 0 ? 1.12 : 0.92;
      const alt1 = lod === 0 && (i + 1) % 2 === 0 ? 1.12 : 0.92;
      const j0 = (0.82 + 0.3 * hash2(i, t, 11)) * (lod === 0 ? alt0 : 1);
      const j1 = (0.82 + 0.3 * hash2((i + 1) % seg, t, 11)) * (lod === 0 ? alt1 : 1);
      const p0 = [Math.cos(a0) * r * j0, Math.sin(a0) * r * j0, baseZ];
      const p1 = [Math.cos(a1) * r * j1, Math.sin(a1) * r * j1, baseZ];
      const n0 = norm(Math.cos(a0), Math.sin(a0), 0.55 * r);
      const n1 = norm(Math.cos(a1), Math.sin(a1), 0.55 * r);
      const am = (a0 + a1) / 2;
      const na = norm(Math.cos(am), Math.sin(am), 0.55 * r);
      // AO: bordo del piano scuro (sotto il piano superiore), punta chiara; i piani bassi piu' bui
      const aoBase = 0.22 + 0.28 * f;
      b.tri(p0, p1, apex, n0, n1, na, [aoBase, aoBase, 0.99]);
    }
  }
  return b.done();
}

export function buildRound(lod: 0 | 1): MeshData {
  const b = new Builder();
  const seg = lod === 0 ? 10 : 6;
  const rings = lod === 0 ? 5 : 3;
  if (lod === 0) prism(b, 5, 0.08, 0, 0.5, 0.7);
  const cz = 0.62;
  const rz = 0.38;
  // lobi grandi (3 cluster di rami) + rumore a vertice: chioma "a cavolfiore" anche vista dall'alto
  const vert = (k: number, i: number): { p: number[]; n: number[]; ao: number } => {
    const ii = i % seg;
    const phi = (Math.PI * k) / rings;
    const th = (ii / seg) * Math.PI * 2 + k * 0.5;
    const lobe = 1 + 0.16 * Math.sin(th * 3 + 1.3) + 0.1 * Math.sin(th * 5 + 0.4);
    const lump = k === 0 || k === rings ? 1 : (0.82 + 0.36 * hash2(ii, k, 5)) * lobe;
    const sx = Math.sin(phi) * Math.cos(th) * lump;
    const sy = Math.sin(phi) * Math.sin(th) * lump;
    const sz = Math.cos(phi);
    // AO: alto chiaro, bordo/fianchi scuri, con variazione per lumache di foglie
    const ao = Math.min(0.99, Math.max(0.2, 0.3 + 0.62 * (sz * 0.5 + 0.5) + 0.12 * (lump - 1)));
    return { p: [sx, sy, cz + sz * rz * (0.9 + 0.2 * lump)], n: norm(sx, sy, sz * 1.6), ao };
  };
  for (let k = 0; k < rings; k++) {
    for (let i = 0; i < seg; i++) {
      const a = vert(k, i);
      const bb = vert(k, i + 1);
      const c = vert(k + 1, i);
      const d = vert(k + 1, i + 1);
      if (k > 0) b.tri(a.p, c.p, bb.p, a.n, c.n, bb.n, [a.ao, c.ao, bb.ao]);
      if (k < rings - 1) b.tri(bb.p, c.p, d.p, bb.n, c.n, d.n, [bb.ao, c.ao, d.ao]);
    }
  }
  return b.done();
}

export function buildBoulder(): MeshData {
  const b = new Builder();
  const t = (1 + Math.sqrt(5)) / 2;
  const raw = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const verts = raw.map((v, i) => {
    const n = norm(v[0], v[1], v[2]);
    const r = 0.78 + 0.36 * hash2(i, 3, 9);
    // z ruotato: il fondo e' appiattito (mezza interrata)
    const z = Math.max(-0.12, ((n[2] * r + 1) / 2) * 0.95 - 0.08);
    return [n[0] * r, n[1] * r * (0.85 + 0.3 * hash2(i, 4, 9)), z];
  });
  const faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (const [i0, i1, i2] of faces) {
    const a = verts[i0];
    const bb = verts[i1];
    const c = verts[i2];
    const ux = bb[0] - a[0];
    const uy = bb[1] - a[1];
    const uz = bb[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let n = norm(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    // normale verso l'esterno
    const cx = (a[0] + bb[0] + c[0]) / 3;
    const cy = (a[1] + bb[1] + c[1]) / 3;
    const cz = (a[2] + bb[2] + c[2]) / 3 - 0.4;
    if (n[0] * cx + n[1] * cy + n[2] * cz < 0) n = [-n[0], -n[1], -n[2]];
    b.tri(a, bb, c, n, n, n, 2.5);
  }
  return b.done();
}
