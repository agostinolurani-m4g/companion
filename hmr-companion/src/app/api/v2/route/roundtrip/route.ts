import { NextResponse } from "next/server";
import type { UserRouteActivity } from "@/lib/db";
import { requireV2Beta } from "@/lib/auth";
import { getOpenRouteServiceApiKey } from "@/lib/env";
import { isRoutePreference, type RoutePreference } from "@/lib/openrouteservice-route";
import { targetLengthKmFromDuration, type RoundTripResponse } from "@/lib/roundtrip";
import { generateRoundTrips } from "@/lib/roundtrip-server";
import { USER_ROUTE_ACTIVITIES } from "@/lib/sports";

export const runtime = "nodejs";
export const maxDuration = 60;

const VALID_ACTIVITIES = new Set<UserRouteActivity>(USER_ROUTE_ACTIVITIES);
const MIN_KM = 1;
const MAX_KM = 150;

export async function POST(req: Request) {
  const auth = await requireV2Beta();
  if (!auth) return NextResponse.json({ error: "Non autorizzato" }, { status: 403 });

  try {
    const body = (await req.json()) as {
      start?: [number, number];
      activity?: string;
      lengthKm?: number;
      durationMin?: number;
      preference?: string;
      count?: number;
    };
    const start = body.start;
    if (
      !Array.isArray(start) ||
      start.length < 2 ||
      !Number.isFinite(start[0]) ||
      !Number.isFinite(start[1]) ||
      Math.abs(start[0]) > 180 ||
      Math.abs(start[1]) > 90
    ) {
      return NextResponse.json({ error: "Serve un punto di partenza [lng,lat]" }, { status: 400 });
    }
    const activity = (body.activity ?? "hike") as UserRouteActivity;
    if (!VALID_ACTIVITIES.has(activity)) return NextResponse.json({ error: "activity non valida" }, { status: 400 });

    let targetKm = 0;
    if (typeof body.lengthKm === "number" && body.lengthKm > 0) targetKm = body.lengthKm;
    else if (typeof body.durationMin === "number" && body.durationMin > 0) {
      targetKm = targetLengthKmFromDuration(activity, body.durationMin);
    }
    if (!(targetKm >= MIN_KM)) {
      return NextResponse.json({ error: `Indica una lunghezza (almeno ${MIN_KM} km) o una durata` }, { status: 400 });
    }
    targetKm = Math.min(MAX_KM, targetKm);

    const apiKey = getOpenRouteServiceApiKey();
    if (!apiKey) {
      return NextResponse.json(
        { error: "Generatore di giri non disponibile: manca la chiave del servizio di instradamento (OpenRouteService) sul server." },
        { status: 503 },
      );
    }

    const preference: RoutePreference = isRoutePreference(body.preference) ? body.preference : "recommended";
    const count = Math.max(1, Math.min(5, Math.round(body.count ?? 3)));
    const variants = await generateRoundTrips({
      start: [start[0], start[1]],
      activity,
      targetKm,
      preference,
      count,
      apiKey,
      owner: auth.email,
    });

    const res: RoundTripResponse = {
      variants,
      target_km: targetKm,
      start: [start[0], start[1]],
      ...(variants.length === 0
        ? { message: "Nessun giro ad anello adatto da qui: prova un'altra lunghezza o sposta la partenza su un sentiero o una strada." }
        : {}),
    };
    return NextResponse.json(res);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Errore nella generazione dei giri" }, { status: 500 });
  }
}
