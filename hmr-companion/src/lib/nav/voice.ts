import type { UserRouteActivity } from "@/lib/sports";
import { spokenDistM } from "./geo";
import { maneuverLabel, noticeSpoken, type Maneuver, type Notice } from "./maneuvers";

/** Velocità di riferimento (m/s) per sport: a questa velocità le soglie sono 400 / 120 m. */
const REF_SPEED: Partial<Record<UserRouteActivity, number>> = {
  hike: 2,
  walk: 2,
  snowshoe: 1.6,
  ferrata: 1.3,
  alpinism: 1.5,
  trail_run: 3,
  run: 3.2,
  ski: 3,
  nordic: 3.5,
  road: 7,
  gravel: 5.5,
  mtb: 4.5,
  ebike: 6,
  bikepacking: 4.5,
};

export type VoiceThresholds = { far: number; near: number; now: number };

export function voiceThresholds(activity: UserRouteActivity, speedMps: number | null | undefined): VoiceThresholds {
  const ref = REF_SPEED[activity] ?? 2;
  const v = speedMps != null && speedMps > 0.3 ? speedMps : ref;
  const f = Math.max(0.6, Math.min(3, v / ref));
  return { far: Math.round(400 * f), near: Math.round(120 * f), now: Math.max(15, Math.min(60, Math.round(25 * f))) };
}

export type Utterance = { key: string; text: string; /** true se deve far vibrare. */ haptic: boolean };

export function spokenManeuver(m: Maneuver, distM: number | null): string {
  const what = m.kind === "arrive" ? "arrivo" : maneuverLabel(m).toLowerCase();
  if (distM == null) return m.kind === "arrive" ? "Sei arrivato" : `Ora, ${what}`;
  return `Tra ${spokenDistM(distM)}, ${what}`;
}

/** Decide cosa dire e quando, senza mai ripetere lo stesso annuncio. */
export class VoiceScheduler {
  private said = new Set<string>();

  reset() {
    this.said.clear();
  }

  update(
    alongM: number,
    speedMps: number | null | undefined,
    activity: UserRouteActivity,
    maneuvers: Maneuver[],
    notices: Notice[],
  ): Utterance | null {
    const th = voiceThresholds(activity, speedMps);

    // Prossima manovra non ancora superata.
    const next = maneuvers.find((m) => m.distM >= alongM - 8);
    if (next) {
      const dist = next.distM - alongM;
      if (next.kind === "straight") {
        if (dist <= th.near && this.mark(`${next.id}:s`)) {
          return { key: `${next.id}:s`, text: `Prosegui dritto. Prossima indicazione tra ${spokenDistM(next.aheadM ?? 0)}`, haptic: false };
        }
      } else {
        const stage = dist <= th.now ? "now" : dist <= th.near ? "near" : dist <= th.far ? "far" : null;
        if (stage) {
          const key = `${next.id}:${stage}`;
          // Se si salta uno stadio (GPS lento), si annuncia il piu' urgente e si segnano superati i precedenti.
          const earlier = stage === "now" ? ["far", "near"] : stage === "near" ? ["far"] : [];
          const fresh = !this.said.has(key);
          for (const e of earlier) this.said.add(`${next.id}:${e}`);
          if (fresh && this.mark(key)) {
            const text = stage === "now" ? spokenManeuver(next, null) : spokenManeuver(next, stage === "far" ? Math.round(dist / 50) * 50 : Math.round(dist / 10) * 10);
            return { key, text, haptic: stage !== "far" };
          }
        }
      }
    }

    // Salite/discese in arrivo.
    for (const n of notices) {
      const dist = n.distM - alongM;
      if (dist <= th.near * 1.5 && dist >= -n.lengthM * 0.3 && this.mark(`${n.id}:n`)) {
        return { key: `${n.id}:n`, text: noticeSpoken(n), haptic: false };
      }
    }
    return null;
  }

  private mark(key: string): boolean {
    if (this.said.has(key)) return false;
    this.said.add(key);
    return true;
  }
}
