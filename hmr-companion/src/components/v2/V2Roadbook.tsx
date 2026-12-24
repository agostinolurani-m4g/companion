"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "@/components/v2/ui/Icon";
import RoadbookProfile, { ProfileLegend } from "@/components/v2/roadbook/RoadbookProfile";
import { stageDayLabel } from "@/components/v2/V2StageList";
import { detectCountries, COUNTRY_NUMBERS, EMERGENCY_112_NOTE } from "@/lib/emergency";
import { sampleElevationsForLine } from "@/lib/elevation";
import { fetchJson } from "@/lib/fetch-json";
import { buildStages, type ProfilePoint } from "@/lib/multiday";
import { formatOutingDate, OUTING_STOP_KIND_META, outingDays, type OutingDto, type OutingStopDto } from "@/lib/outings-types";
import { stageRows } from "@/lib/roadbook-plan";
import {
  buildGpx,
  buildTcxCourse,
  exportFileName,
  waypointsFromPlan,
  type ExportPointKind,
  type ExportWaypoint,
} from "@/lib/route-export";
import { formatDuration } from "@/lib/route-time";
import { tripPlanHref } from "@/lib/safety/trip-plan";
import { activityLabel, SPORTS, type UserRouteActivity } from "@/lib/sports";
import { useSupplyPlan } from "@/lib/use-supply-plan";

type RouteInfo = {
  id: string;
  name: string;
  owner: string;
  activity: UserRouteActivity;
  length_km: number;
  elev_gain_m: number;
  elev_loss_m: number;
  geojson: unknown;
};

type Cached = { outing: OutingDto; route: RouteInfo | null; profile: ProfilePoint[]; savedAt: string };

const CACHE_PREFIX = "hmr.v2.roadbook.";
const CACHE_KEEP = 5;

function readCache(id: string): Cached | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + id);
    return raw ? (JSON.parse(raw) as Cached) : null;
  } catch {
    return null;
  }
}

function writeCache(id: string, data: Cached): void {
  const put = () => localStorage.setItem(CACHE_PREFIX + id, JSON.stringify(data));
  const others = () => {
    const out: { k: string; at: string }[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(CACHE_PREFIX) || k === CACHE_PREFIX + id) continue;
      let at = "";
      try {
        at = (JSON.parse(localStorage.getItem(k) ?? "{}") as { savedAt?: string }).savedAt ?? "";
      } catch {
        /* voce corrotta: la più vecchia */
      }
      out.push({ k, at });
    }
    return out.sort((a, b) => a.at.localeCompare(b.at));
  };
  try {
    const old = others();
    for (const o of old.slice(0, Math.max(0, old.length - (CACHE_KEEP - 1)))) localStorage.removeItem(o.k);
    put();
  } catch {
    // quota piena: libera la più vecchia e riprova una volta
    try {
      const old = others();
      if (old[0]) localStorage.removeItem(old[0].k);
      put();
    } catch {
      /* niente copia offline: il roadbook funziona comunque online */
    }
  }
}

function lineCoords(g: unknown): [number, number][] {
  const out: [number, number][] = [];
  const visit = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (o.type === "FeatureCollection" && Array.isArray(o.features)) o.features.forEach(visit);
    else if (o.type === "Feature") visit(o.geometry);
    else if (o.type === "LineString" && Array.isArray(o.coordinates))
      for (const c of o.coordinates as number[][]) out.push([c[0], c[1]]);
    else if (o.type === "MultiLineString" && Array.isArray(o.coordinates))
      for (const l of o.coordinates as number[][][]) for (const c of l) out.push([c[0], c[1]]);
  };
  visit(g);
  return out;
}

function stopExportKind(s: OutingStopDto): ExportPointKind {
  if (s.overnight) return "overnight";
  switch (s.kind) {
    case "water":
      return "water";
    case "hut":
    case "bivouac":
    case "lodging":
      return "sleep";
    case "restaurant":
      return "food";
    case "supermarket":
      return "shop";
    case "viewpoint":
      return "summit";
    default:
      return "generic";
  }
}

function download(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CAT_LABEL: Record<string, string> = { water: "Acqua", food: "Cibo", sleep: "Dormire", bike: "Bici", bailout: "Uscita" };

function fmtSavedAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("it-IT", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function V2Roadbook({ outingId }: { outingId: string }) {
  const [outing, setOuting] = useState<OutingDto | null>(null);
  const [route, setRoute] = useState<RouteInfo | null>(null);
  const [profile, setProfile] = useState<ProfilePoint[]>([]);
  const [offlineAt, setOfflineAt] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [edge, setEdge] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const d = await fetchJson<{ outing: OutingDto; route: RouteInfo | null }>(`/api/v2/outings/${encodeURIComponent(outingId)}`);
      setOuting(d.outing);
      setRoute(d.route);
      setOfflineAt(null);
      setErr(null);
    } catch (e) {
      const c = readCache(outingId);
      if (c?.outing) {
        setOuting(c.outing);
        setRoute(c.route);
        setProfile(c.profile ?? []);
        setOfflineAt(c.savedAt);
      } else {
        setErr(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setLoaded(true);
    }
  }, [outingId]);

  useEffect(() => {
    void load();
  }, [load]);

  const coords = useMemo(() => (route ? lineCoords(route.geojson) : []), [route]);

  // Profilo: solo online (offline arriva dalla copia salvata).
  useEffect(() => {
    if (offlineAt || coords.length < 2) return;
    let cancelled = false;
    void sampleElevationsForLine(coords)
      .then(({ sampled, elevationM, distanceKm, available }) => {
        if (cancelled || !available) return;
        setProfile(sampled.map((p, i) => [p[0], p[1], elevationM[i] ?? null, distanceKm[i] ?? 0] as const));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [coords, offlineAt]);

  // Copia offline a ogni caricamento riuscito.
  useEffect(() => {
    if (!outing || offlineAt) return;
    const prev = readCache(outingId);
    const keepProfile = profile.length >= 2 ? profile : (prev?.profile ?? []);
    writeCache(outingId, { outing, route, profile: keepProfile, savedAt: new Date().toISOString() });
  }, [outing, route, profile, offlineAt, outingId]);

  const overnights = useMemo(
    () =>
      (outing?.stops ?? [])
        .filter((s) => s.role === "stop" && s.overnight && s.along_km != null)
        .map((s) => ({ km: s.along_km as number, name: s.name, exposed: s.kind === "bivouac" || s.kind === "other" })),
    [outing?.stops],
  );
  const overnightKms = useMemo(() => overnights.map((o) => o.km), [overnights]);
  const activity: UserRouteActivity = route?.activity ?? outing?.activity ?? "hike";
  const stages = useMemo(
    () => (profile.length >= 2 ? buildStages(profile, overnights, activity) : []),
    [profile, overnights, activity],
  );

  const supply = useSupplyPlan({
    routeCoords: coords.length >= 2 ? coords : null,
    profile: profile.length >= 2 ? profile : null,
    activity,
    startDate: outing?.outing_date ?? null,
    startTime: outing?.start_time ?? null,
    overnightKms,
  });
  const plan = supply.plan;

  const extraWaypoints = useMemo<ExportWaypoint[]>(() => {
    const out: ExportWaypoint[] = [];
    if (profile.length >= 2) {
      const a = profile[0];
      const b = profile[profile.length - 1];
      out.push({ name: "Partenza", lat: a[1], lng: a[0], km: 0, kind: "start" });
      out.push({ name: "Arrivo", lat: b[1], lng: b[0], km: b[3], kind: "finish" });
    }
    for (const s of outing?.stops ?? []) {
      if (s.role !== "stop") continue;
      out.push({
        name: s.name || OUTING_STOP_KIND_META[s.kind].label,
        lat: s.lat,
        lng: s.lng,
        km: s.along_km,
        kind: stopExportKind(s),
        desc: s.note || null,
      });
    }
    return out;
  }, [profile, outing?.stops]);

  const totalKm = profile.length >= 2 ? profile[profile.length - 1][3] : (route?.length_km ?? 0);
  const totalMin = stages.reduce((s, x) => s + x.duration_min, 0);
  const days = stages.length || (outing ? outingDays(outing.stops) : 1);
  const title = outing?.title || route?.name || "Roadbook";

  const doExport = (fmt: "gpx" | "tcx", day: number | null) => {
    if (profile.length < 2) return;
    const st = day != null ? stages.find((s) => s.day === day) : null;
    const range = st ? { fromKm: st.from_km, toKm: st.to_km } : {};
    const name = st ? `${title} - giorno ${st.day}` : title;
    const maxPts = edge ? 200 : 50;
    const wps = waypointsFromPlan(plan, extraWaypoints, { ...range, ...(fmt === "tcx" ? { max: maxPts } : {}) });
    if (fmt === "gpx") {
      download(buildGpx({ name, profile, waypoints: wps, desc: outing?.notes || null, ...range }), exportFileName(title, "gpx", day), "application/gpx+xml");
    } else {
      download(
        buildTcxCourse({ name, profile, waypoints: wps, startIso: plan?.start.iso ?? null, maxCoursePoints: maxPts, ...range }),
        exportFileName(title, "tcx", day),
        "application/vnd.garmin.tcx+xml",
      );
    }
    setNotice(`${fmt.toUpperCase()} scaricato`);
    setTimeout(() => setNotice(null), 2200);
  };

  if (!loaded) return <p className="p-4 text-sm text-[color:var(--hmr-muted)]">Carico il roadbook…</p>;
  if (err || !outing) {
    return (
      <div className="p-4 text-sm">
        <p className="text-[color:var(--hmr-danger)]">{err ?? "Gita non trovata."}</p>
        <p className="mt-1 text-[color:var(--hmr-muted)]">Senza rete serve un roadbook già aperto una volta su questo telefono.</p>
      </div>
    );
  }

  // Numeri di emergenza di tutti i paesi attraversati (partenza, arrivo e alcuni punti intermedi).
  const samplePts: (readonly [number, number])[] =
    profile.length >= 2
      ? [0, 0.25, 0.5, 0.75, 1].map((f) => profile[Math.round(f * (profile.length - 1))]).map((p) => [p[0], p[1]] as const)
      : coords.length
        ? [coords[0], coords[coords.length - 1]]
        : [];
  const countryCodes: (keyof typeof COUNTRY_NUMBERS)[] = [];
  for (const [lng, lat] of samplePts) {
    for (const c of detectCountries(lat, lng).countries) if (!countryCodes.includes(c)) countryCodes.push(c);
  }
  const groups = countryCodes.length ? countryCodes.map((c) => COUNTRY_NUMBERS[c]) : [COUNTRY_NUMBERS.EU];
  const hasPlanB = (plan?.gaps ?? []).length > 0;

  return (
    <div className="roadbook-root h-full min-h-0 overflow-y-auto bg-[color:var(--hmr-bg)] p-3 print:h-auto print:overflow-visible print:bg-white print:p-0 lg:p-5">
      {/* Barra strumenti: non si stampa */}
      <div className="mx-auto mb-3 max-w-[820px] space-y-2 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/v2/gite/${encodeURIComponent(outingId)}`} className="ui-btn ui-btn-ghost">
            <Icon name="chevronLeft" size={15} />
            Gita
          </Link>
          <button type="button" className="ui-btn ui-btn-primary" onClick={() => window.print()}>
            <Icon name="download" size={15} />
            Stampa / PDF
          </button>
          <button type="button" className="ui-btn" disabled={profile.length < 2} onClick={() => doExport("gpx", null)}>
            <Icon name="download" size={15} />
            GPX completo
          </button>
          <button type="button" className="ui-btn" disabled={profile.length < 2} onClick={() => doExport("tcx", null)}>
            <Icon name="download" size={15} />
            TCX per Garmin/Wahoo
          </button>
          <label className="flex min-h-[44px] items-center gap-1.5 text-[12.5px] text-[color:var(--hmr-muted)]">
            <input type="checkbox" className="h-5 w-5 shrink-0" checked={edge} onChange={(e) => setEdge(e.target.checked)} />
            Ciclocomputer Edge (fino a 200 punti)
          </label>
          {outing.status === "planned" ? (
            <Link
              href={tripPlanHref({
                itinerary: title,
                sport: SPORTS[activity]?.label,
                routeId: route?.id ?? null,
                departAt: plan && !plan.start.assumed ? Date.parse(plan.start.iso) : null,
                returnAt: plan && !plan.start.assumed ? Date.parse(plan.finish.iso) : null,
              })}
              className="ui-btn"
              title="Piano di uscita e check-in di rientro per chi resta a casa"
            >
              <Icon name="shield" size={15} />
              Avvisa a casa
            </Link>
          ) : null}
          {notice ? <span className="text-[13px] text-[color:var(--hmr-accent)]" role="status">{notice}</span> : null}
        </div>
        {stages.length > 1 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
            <span className="text-[color:var(--hmr-muted)]">Per giorno:</span>
            {stages.map((s) => (
              <span key={s.day} className="inline-flex items-center gap-1">
                Giorno {s.day}:
                <button type="button" className="ui-btn" onClick={() => doExport("gpx", s.day)}>
                  GPX
                </button>
                <button type="button" className="ui-btn" onClick={() => doExport("tcx", s.day)}>
                  TCX
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {offlineAt ? (
          <p className="inline-block rounded-full border border-[color:var(--hmr-warn)] px-3 py-1 text-[12px] font-semibold text-[color:var(--hmr-warn)]">
            Roadbook offline · salvato il {fmtSavedAt(offlineAt)}
          </p>
        ) : (
          <p className="text-[12px] text-[color:var(--hmr-muted)]">Aperto una volta con la rete, resta disponibile offline su questo telefono.</p>
        )}
        {supply.loading || supply.enriching ? (
          <p className="text-[12px] text-[color:var(--hmr-muted)]">{supply.loading ? "Cerco acqua e cibo lungo il percorso…" : "Completo con OpenStreetMap…"}</p>
        ) : null}
        {supply.error ? <p className="text-[13px] text-[color:var(--hmr-danger)]">Rifornimenti non disponibili: {supply.error}</p> : null}
        <details className="ui-card p-3 text-[12.5px]">
          <summary className="cursor-pointer font-semibold">Come caricarlo sul tuo GPS</summary>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-[color:var(--hmr-muted)]">
            <li>
              <b className="text-[color:var(--hmr-text)]">Garmin:</b>{" "}importa il file .tcx in Garmin Connect (Allenamento e pianificazione → Percorsi → Importa) e invialo al dispositivo: acqua e cibo diventano punti del percorso. Sugli orologi al massimo 50 punti: per traversate lunghe usa un file per giorno.
            </li>
            <li>
              <b className="text-[color:var(--hmr-text)]">Wahoo:</b>{" "}apri il file .tcx o .gpx dal telefono con l&apos;app Wahoo (Condividi → Wahoo).
            </li>
            <li>
              <b className="text-[color:var(--hmr-text)]">Hammerhead Karoo:</b>{" "}importa il .gpx dalla dashboard Hammerhead (Percorsi → Importa). I punti potrebbero non comparire: tieni il roadbook stampato.
            </li>
            <li>
              <b className="text-[color:var(--hmr-text)]">COROS e altri:</b>{" "}importa il .gpx dall&apos;app; i waypoint vengono mantenuti.
            </li>
          </ul>
        </details>
      </div>

      {/* Foglio: carta bianca, inchiostro nero, anche a schermo */}
      <article className="roadbook-sheet mx-auto max-w-[820px] rounded-lg bg-white p-4 text-[11px] leading-snug text-black shadow-sm print:max-w-none print:rounded-none print:p-0 print:text-[10pt] print:shadow-none lg:p-6">
        <header className="border-b-2 border-black pb-2">
          <p className="text-[10px] font-bold uppercase tracking-wider text-neutral-700">{activityLabel(activity)} · Roadbook</p>
          <h1 className="text-[20px] font-extrabold leading-tight print:text-[17pt]">{title}</h1>
          <p className="mt-0.5 text-neutral-800">
            {outing.outing_date ? formatOutingDate(outing.outing_date) : "data non impostata"}
            {outing.start_time ? ` · partenza ${outing.start_time}` : ""}
            {` · ${days} ${days === 1 ? "giorno" : "giorni"}`}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-5">
            {[
              ["Distanza", totalKm > 0 ? `${totalKm.toFixed(1)} km` : "—"],
              // Stessi numeri delle tabelle di tappa (profilo levigato), non le statistiche salvate della traccia.
              ["Salita", stages.length ? `${stages.reduce((a, x) => a + x.gain_m, 0)} m` : route ? `${Math.round(route.elev_gain_m)} m` : "—"],
              ["Discesa", stages.length ? `${stages.reduce((a, x) => a + x.loss_m, 0)} m` : route ? `${Math.round(route.elev_loss_m)} m` : "—"],
              ["Tempo stimato", totalMin > 0 ? formatDuration(totalMin) : "—"],
              ["Giorni", String(days)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-[9.5px] font-semibold uppercase tracking-wide text-neutral-600">{k}</dt>
                <dd className="text-[14px] font-bold tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-2 border border-black p-2" style={{ breakInside: "avoid" }}>
            <p className="text-[12px] font-extrabold">Emergenza 112</p>
            <ul className="mt-0.5 grid gap-x-4 sm:grid-cols-2">
              {groups.map((g) => (
                <li key={g.code}>
                  <span className="font-bold">{g.name}:</span>{" "}
                  {g.numbers.map((n, i) => (
                    <span key={n.number + i}>
                      {i ? " · " : ""}
                      <b>{n.number}</b> {n.label}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
            <p className="mt-0.5 text-[9.5px] text-neutral-700">{EMERGENCY_112_NOTE}</p>
          </div>
        </header>

        {profile.length >= 2 ? (
          <section className="mt-3" style={{ breakInside: "avoid" }}>
            <h2 className="text-[12px] font-extrabold uppercase tracking-wide">Profilo altimetrico</h2>
            <RoadbookProfile profile={profile} plan={plan} stageKms={overnightKms} />
            <ProfileLegend />
          </section>
        ) : (
          <p className="mt-3 text-neutral-700">Profilo altimetrico non disponibile: servono i dati di quota della traccia.</p>
        )}

        {hasPlanB || (plan && plan.gaps.length === 0) ? (
          <section className="mt-3" style={{ breakInside: "avoid" }}>
            <h2 className="text-[12px] font-extrabold uppercase tracking-wide">Tratti scoperti</h2>
            {plan && plan.gaps.length ? (
              <ul className="mt-1 space-y-1.5">
                {plan.gaps.map((g, i) => (
                  <li key={i} className="border-l-4 border-black bg-neutral-100 px-2 py-1" style={{ breakInside: "avoid" }}>
                    <p className="font-bold">
                      {g.severity === "danger" ? "⚠ " : ""}
                      Senza {g.category === "water" ? "acqua" : "cibo"}: km {g.fromKm.toFixed(1)} – {g.toKm.toFixed(1)}{" "}
                      <span className="font-normal">
                        ({(g.toKm - g.fromKm).toFixed(1)} km, circa {g.hours.toFixed(1)} h
                        {g.night ? ", di notte" : ""}
                        {g.holiday ? ", domenica/festivo" : ""})
                      </span>
                    </p>
                    {g.planB.length ? (
                      <p className="text-neutral-800">
                        Piano B:{" "}
                        {g.planB
                          .map((b) => `${b.candidate.name?.trim() || b.candidate.kindLabel} (km ${b.candidate.alongKm.toFixed(1)}${b.onRoute ? "" : `, deviazione ${(b.candidate.offRouteM / 1000).toFixed(1)} km`}; ${b.open.state === "unknown" ? "orari sconosciuti" : b.open.label})`)
                          .join(" · ")}
                      </p>
                    ) : (
                      <p className="text-neutral-800">Nessuna alternativa trovata: parti con scorta sufficiente.</p>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-neutral-800">Nessun tratto lungo senza acqua o cibo secondo i dati disponibili (soglie {plan?.thresholds.waterHours} h acqua, {plan?.thresholds.foodHours} h cibo).</p>
            )}
          </section>
        ) : null}

        {!plan && profile.length >= 2 && !supply.loading ? (
          <p className="mt-3 border border-neutral-400 p-2 text-neutral-800">Rifornimenti non disponibili: il piano acqua e cibo non è stato calcolato (serve la rete la prima volta).</p>
        ) : null}

        {stages.length === 0 && profile.length < 2 ? (
          <p className="mt-3 text-neutral-700">Tappe non disponibili senza il profilo altimetrico.</p>
        ) : null}

        {stages.map((st, idx) => {
          const rows = stageRows(plan, st.day, st.from_km, st.to_km);
          const bail = (plan?.bailouts ?? []).filter((b) => b.day === st.day);
          const sleep = plan?.sleepNearStageEnd.find((s) => s.day === st.day);
          const fromName = idx === 0 ? "Partenza" : (stages[idx - 1].overnight_name ?? "Pernotto");
          const toName = idx === stages.length - 1 ? "Arrivo" : (st.overnight_name ?? "Pernotto");
          return (
            <section key={st.day} className="roadbook-stage mt-4">
              <h2 className="border-b border-black text-[13px] font-extrabold">
                {stages.length > 1 ? stageDayLabel(outing.outing_date, st.day) : "Tappa"}
              </h2>
              <p className="mt-0.5 font-semibold">
                {st.length_km.toFixed(1)} km · +{Math.round(st.gain_m)} m / −{Math.round(st.loss_m)} m · {formatDuration(st.duration_min)} · {fromName} → {toName}
              </p>
              {rows.length ? (
                <div className="overflow-x-auto overscroll-x-contain"><table className="mt-1 w-full min-w-[460px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-black text-[9.5px] uppercase tracking-wide">
                      <th className="w-10 py-0.5 pr-1">km</th>
                      <th className="w-11 py-0.5 pr-1">ora</th>
                      <th className="py-0.5 pr-1">punto</th>
                      <th className="w-14 py-0.5 pr-1">tipo</th>
                      <th className="py-0.5 pr-1">all&apos;arrivo</th>
                      <th className="py-0.5">note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-b border-neutral-300 align-top" style={{ breakInside: "avoid" }}>
                        <td className="py-0.5 pr-1 font-bold tabular-nums">{r.km.toFixed(1)}</td>
                        <td className="py-0.5 pr-1 tabular-nums">{r.time}</td>
                        <td className="py-0.5 pr-1 font-semibold">{r.name}</td>
                        <td className="py-0.5 pr-1">{CAT_LABEL[r.category] ?? r.typeLabel}</td>
                        <td className="py-0.5 pr-1">{r.open}</td>
                        <td className="py-0.5 text-neutral-800">{r.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              ) : (
                <p className="mt-1 text-neutral-700">{plan ? "Nessun punto di rifornimento sul percorso in questa tappa." : "Punti di rifornimento non disponibili."}</p>
              )}
              {bail.length && bail.some((b) => b.train || b.bus || b.lift) ? (
                <div className="mt-1.5" style={{ breakInside: "avoid" }}>
                  <p className="font-bold">Vie d&apos;uscita</p>
                  {bail.map((b, i) => (
                    <ul key={i} className="list-disc pl-5">
                      {([["Treno", b.train], ["Bus", b.bus], ["Impianto", b.lift]] as const).map(([lab, s]) =>
                        s ? (
                          <li key={lab}>
                            {lab}: {s.candidate.name?.trim() || s.candidate.kindLabel}, km {s.candidate.alongKm.toFixed(1)}
                            {s.candidate.offRouteM >= 100 ? `, a ${(s.candidate.offRouteM / 1000).toFixed(1)} km dal percorso` : ", sul percorso"}
                            {lab === "Bus" ? " · verifica gli orari" : lab === "Impianto" ? " · stagionale, verifica gli orari" : ""}
                          </li>
                        ) : null,
                      )}
                    </ul>
                  ))}
                </div>
              ) : null}
              {sleep && sleep.options.length ? (
                <div className="mt-1.5" style={{ breakInside: "avoid" }}>
                  <p className="font-bold">Dove dormire (fine tappa, km {sleep.km.toFixed(1)})</p>
                  <ul className="list-disc pl-5">
                    {sleep.options.map((o) => (
                      <li key={o.candidate.id}>
                        {o.candidate.name?.trim() || o.candidate.kindLabel} ({o.candidate.kindLabel}), km {o.candidate.alongKm.toFixed(1)}
                        {o.onRoute ? "" : `, deviazione ${(o.candidate.offRouteM / 1000).toFixed(1)} km`} · {o.open.state === "unknown" ? "orari sconosciuti" : o.open.label}
                        {o.candidate.phone ? ` · tel. ${o.candidate.phone}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
          );
        })}

        <footer className="mt-4 border-t border-black pt-1 text-[9.5px] text-neutral-700">
          Generato da HMR Companion il {new Date().toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" })}. Orari da OpenStreetMap: verifica prima di partire.
        </footer>
      </article>
    </div>
  );
}
