import Icon, { type IconName } from "@/components/v2/ui/Icon";
import type { Maneuver } from "@/lib/nav";

/** Freccia grande della manovra (banner di navigazione). */
export default function TurnArrow({ m, size = 44 }: { m: Pick<Maneuver, "kind" | "dir" | "angleDeg">; size?: number }) {
  let name: IconName = "arrowUp";
  let rot = 0;
  switch (m.kind) {
    case "slight":
      rot = Math.max(-50, Math.min(50, m.angleDeg));
      break;
    case "turn":
      name = m.dir === "left" ? "turnLeft" : "turnRight";
      break;
    case "sharp":
      rot = m.dir === "left" ? -140 : 140;
      break;
    case "uturn":
      name = "uturn";
      break;
    case "arrive":
      name = "flag";
      break;
    default:
      break;
  }
  return <Icon name={name} size={size} strokeWidth={2.4} style={rot ? { transform: `rotate(${rot}deg)` } : undefined} />;
}
