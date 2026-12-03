export type OffRouteOptions = {
  /** Distanza minima per considerarsi fuori percorso, m. */
  baseM?: number;
  /** Tempo continuativo fuori soglia, ms. */
  holdMs?: number;
  /** Tempo continuativo dentro soglia per "di nuovo sul percorso", ms. */
  backMs?: number;
  /** Oltre questa imprecisione la posizione non e' affidabile e non cambia stato, m. */
  maxAccM?: number;
};

export type OffRouteEvent = "off" | "back" | null;

/** Soglia effettiva: 40 m, allargata dalla precisione GPS (mai oltre 100 m). */
export function offRouteThreshold(accM: number | null | undefined, baseM = 40): number {
  return Math.max(baseM, Math.min(100, (accM ?? 0) * 1.5));
}

export class OffRouteDetector {
  private offSince: number | null = null;
  private onSince: number | null = null;
  private _off = false;
  private readonly o: Required<OffRouteOptions>;
  constructor(opts: OffRouteOptions = {}) {
    this.o = { baseM: 40, holdMs: 10_000, backMs: 3_000, maxAccM: 100, ...opts };
  }

  get isOff() {
    return this._off;
  }

  reset() {
    this._off = false;
    this.offSince = null;
    this.onSince = null;
  }

  update(tMs: number, offM: number, accM: number | null | undefined): OffRouteEvent {
    if ((accM ?? 0) > this.o.maxAccM) return null;
    const thr = offRouteThreshold(accM, this.o.baseM);
    if (!this._off) {
      if (offM > thr) {
        if (this.offSince == null) this.offSince = tMs;
        if (tMs - this.offSince >= this.o.holdMs) {
          this._off = true;
          this.onSince = null;
          return "off";
        }
      } else this.offSince = null;
      return null;
    }
    if (offM <= thr * 0.7) {
      if (this.onSince == null) this.onSince = tMs;
      if (tMs - this.onSince >= this.o.backMs) {
        this.reset();
        return "back";
      }
    } else this.onSince = null;
    return null;
  }
}
