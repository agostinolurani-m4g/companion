"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Icon from "@/components/v2/ui/Icon";
import V2StageList from "@/components/v2/V2StageList";
import { buildStages, suggestOvernightKms, type ProfilePoint } from "@/lib/multiday";
import { isBikeActivity, snapOvernightsToShelters, type ShelterSnapCandidate } from "@/lib/route-analysis";
import type { SupplyCandidate } from "@/lib/supply-types";
import {
  OUTING_STOP_KIND_META,
  OUTING_STOP_KINDS,
  outingDays,
  stopKindFromOutdoorKind,
  type OutingStopKind,
} from "@/lib/outings-types";

const V2SupplyPlan = dynamic(() => import("@/components/v2/V2SupplyPlan"), { ssr: false, loading: () => null });
import type { UserRouteActivity } from "@/lib/sports";
import type { OutingDraftApi } from "@/lib/use-outing-draft";

type GroupItem = { id: string; name: string };

/** Scorciatoie di ricerca lungo il percorso (gestite dal planner). */
export type AlongSearchKind = "huts" | "food" | "supermarket" | "water";

const ALONG_SEARCH: { id: AlongSearchKind; label: string }[] = [
  { id: "huts", label: "Rifugi e bivacchi" },
  { id: "food", label: "Ristoranti" },
  { id: "supermarket", label: "Supermercati" },
  { id: "water", label: "Acqua" },
];

type Props = {
  api: OutingDraftApi;
  /** Il percorso ha una traccia calcolata (servono partenza e arrivo). */
  hasRoute: boolean;
  onFindAlong?: (kind: AlongSearchKind) => void;
  onFocusStop?: (lng: number, lat: number) => void;
  /** Profilo `[lng, lat, quota, km]` della traccia: serve per dividere la gita in tappe. */
  profile?: readonly ProfilePoint[] | null;
  activity?: UserRouteActivity;
};

/** Tipi di sosta dove ha senso dormire. */
const SLEEP_KINDS = new Set<OutingStopKind>(["hut", "bivouac", "lodging"]);

export default function V2OutingPlanPanel({ api, hasRoute, onFindAlong, onFocusStop, profile = null, activity = "hike" }: Props) {
  const { draft, patch, updateStop, removeStop, addStop } = api;
  const [splitDays, setSplitDays] = useState(2);
  const [maxSleepEleM, setMaxSleepEleM] = useState<number>(() => (isBikeActivity(activity) ? 1800 : 2100));
  const [splitBusy, setSplitBusy] = useState(false);
  const [splitNote, setSplitNote] = useState<string | null>(null);
  const days = outingDays(draft.stops);
  const hasProfile = !!profile && profile.length >= 2;
  const stages = useMemo(
    () =>
      hasProfile
        ? buildStages(
            profile,
            draft.stops
              .filter((s) => s.role === "stop" && s.overnight && s.along_km != null)
              .map((s) => ({ km: s.along_km as number, name: s.name })),
            activity,
          )
        : [],
    [hasProfile, profile, draft.stops, activity],
  );

  const supplyCoords = useMemo(
    () => (hasProfile ? profile.map((p) => [p[0], p[1]] as [number, number]) : null),
    [hasProfile, profile],
  );
  const overnightKms = useMemo(
    () => draft.stops.filter((s) => s.role === "stop" && s.overnight && s.along_km != null).map((s) => s.along_km as number),
    [draft.stops],
  );

  /**
   * Smart Stage Splitter: rimuove i vecchi pernotti auto-generati, cerca i ripari reali lungo la traccia
   * (rifugi, bivacchi, campeggi, hotel) e aggancia ogni fine tappa al miglior candidato entro ±5 km.
   */
  const splitEvenly = async () => {
    if (!hasProfile) return;
    setSplitBusy(true);
    setSplitNote(null);
    try {
      const targetKms = suggestOvernightKms(profile, splitDays, activity);
      if (targetKms.length === 0) return;

      // Rimuovi eventuali pernotti precedenti (ordine inverso sugli indici) per evitare duplicati
      for (let idx = draft.stops.length - 1; idx >= 0; idx--) {
        const s = draft.stops[idx];
        if (s.role === "stop" && s.overnight) removeStop(idx);
      }

      // Carica i ripari reali lungo il corridoio per fare snapping intelligente
      let shelters: ShelterSnapCandidate[] = [];
      if (supplyCoords && supplyCoords.length >= 2) {
        try {
          const res = await fetch("/api/v2/route/supply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ coordinates: supplyCoords, activity }),
          });
          if (res.ok) {
            const data = (await res.json()) as { candidates?: SupplyCandidate[] };
            shelters = (data.candidates ?? [])
              .filter((c) => c.category === "sleep")
              .map((c) => ({
                id: c.id,
                name: c.name?.trim() || c.kindLabel,
                kind:
                  c.kind === "alpine_hut"
                    ? "alpine_hut"
                    : c.kind === "wilderness_hut" || c.kind === "bivouac"
                      ? "bivouac"
                      : c.kind === "camp_site"
                        ? "camp_site"
                        : c.kind === "hotel" || c.kind === "hostel" || c.kind === "guest_house"
                          ? "hotel"
                          : "shelter",
                km: c.alongKm,
                lat: c.lat,
                lng: c.lng,
                detourM: c.offRouteM,
              }));
          }
        } catch {
          /* fallback a split geometrico */
        }
      }

      const snapped = snapOvernightsToShelters(targetKms, shelters, {
        maxSearchKm: 4,
        minStageKm: 4,
        maxSleepEleM: maxSleepEleM > 0 ? maxSleepEleM : null,
        profile,
      });
      let snappedCount = 0;
      let wildCount = 0;
      let highCount = 0;
      let peakNightEle = 0;
      for (const item of snapped) {
        if (item.eleM != null && item.eleM > peakNightEle) peakNightEle = item.eleM;
        if (item.warning === "HIGH_ALTITUDE") highCount++;
        if (item.shelter) {
          snappedCount++;
          addStop({
            kind: stopKindFromOutdoorKind(item.shelter.kind),
            name: `${item.shelter.name}${item.eleM != null ? ` (${item.eleM} m)` : ""}`,
            lng: item.shelter.lng,
            lat: item.shelter.lat,
            overnight: true,
          });
        } else {
          wildCount++;
          let best = profile[0];
          for (const p of profile) if (Math.abs(p[3] - item.km) < Math.abs(best[3] - item.km)) best = p;
          addStop({
            kind: "bivouac",
            name: `Bivacco / tenda${item.eleM != null ? ` (${item.eleM} m)` : ""}`,
            lng: best[0],
            lat: best[1],
            overnight: true,
          });
        }
      }
      const eleHint = peakNightEle > 0 ? ` · quota max notte ${peakNightEle} m` : "";
      if (highCount > 0) {
        setSplitNote(
          `${snappedCount} su riparo${wildCount ? ` · ${wildCount} tenda` : ""}${eleHint}. Attenzione: ${highCount} notte sopra ${maxSleepEleM} m (nessun riparo più basso nel tratto).`,
        );
      } else if (snappedCount > 0 && wildCount === 0) {
        setSplitNote(`Agganciate ${snappedCount} ${snappedCount === 1 ? "notte" : "notti"} a ripari reali${eleHint}.`);
      } else if (wildCount > 0) {
        setSplitNote(
          `${snappedCount > 0 ? `${snappedCount} su riparo reale · ` : ""}${wildCount} ${
            wildCount === 1 ? "notte in tenda (punto più basso nel tratto)" : "notti in tenda (punti più bassi nel tratto)"
          }${eleHint}.`,
        );
      }
    } finally {
      setSplitBusy(false);
    }
  };
  const [groups, setGroups] = useState<GroupItem[]>([]);
  const [participantsText, setParticipantsText] = useState("");

  useEffect(() => {
    setParticipantsText(draft.participants.join(", "));
    // Solo al caricamento di una gita esistente.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.id]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/v2/groups");
        const data = (await res.json()) as { groups?: GroupItem[] };
        if (data.groups) setGroups(data.groups.map((g) => ({ id: g.id, name: g.name })));
      } catch {
        /* opzionale */
      }
    })();
  }, []);

  if (!hasRoute) {
    return (
      <p className="text-[12.5px] text-[color:var(--hmr-muted)]">
        Traccia prima il percorso: la gita si pianifica su una traccia (partenza, arrivo, soste lungo il tragitto).
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {api.loading ? <p className="text-[12px] text-[color:var(--hmr-muted)]">Carico la gita…</p> : null}

      <section className="space-y-2">
        <input
          value={draft.title}
          onChange={(e) => patch({ title: e.target.value })}
          placeholder="Nome della gita (es. Pizzo Coppetto con Luca)"
          aria-label="Nome gita"
          className="ui-input w-full"
        />
        <div className="flex gap-2">
          <input
            type="date"
            value={draft.outing_date}
            onChange={(e) => patch({ outing_date: e.target.value })}
            aria-label="Data"
            className="ui-input min-w-0 flex-1"
          />
          <input
            type="time"
            value={draft.start_time}
            onChange={(e) => patch({ start_time: e.target.value })}
            aria-label="Ora di partenza"
            className="ui-input w-28 shrink-0"
          />
        </div>
      </section>

      <section>
        <h3 className="ui-eyebrow mb-2">Tappe della gita</h3>
        <ol className="space-y-1.5">
          {draft.stops.map((s, i) => {
            const meta = OUTING_STOP_KIND_META[s.kind];
            const roleLabel = s.role === "start" ? "Partenza" : s.role === "end" ? "Arrivo" : meta.label;
            return (
              <li
                key={`${s.role}-${s.ref ?? ""}-${i}`}
                className="flex items-start gap-2 rounded-lg border border-[color:var(--hmr-border)]/60 px-2 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => onFocusStop?.(s.lng, s.lat)}
                  className="mt-0.5 min-h-[44px] w-11 shrink-0 text-right text-[12px] font-bold tabular-nums text-[color:var(--hmr-accent)]"
                  title="Mostra sulla mappa"
                >
                  {s.role === "start" ? "0" : s.along_km != null ? s.along_km.toFixed(1) : "—"}
                  <span className="ml-0.5 text-[11px] font-semibold text-[color:var(--hmr-faint)]">km</span>
                </button>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-1.5">
                    <span aria-hidden>{s.role === "start" ? "🟢" : s.role === "end" ? "🏁" : meta.icon}</span>
                    {s.role === "stop" ? (
                      <select
                        value={s.kind}
                        onChange={(e) => updateStop(i, { kind: e.target.value as OutingStopKind })}
                        aria-label="Tipo sosta"
                        className="min-h-[36px] bg-transparent text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)] pointer-coarse:text-[16px]"
                      >
                        {OUTING_STOP_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {OUTING_STOP_KIND_META[k].label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[color:var(--hmr-faint)]">
                        {roleLabel}
                      </span>
                    )}
                  </div>
                  <input
                    value={s.name}
                    onChange={(e) => updateStop(i, { name: e.target.value })}
                    placeholder={s.role === "start" ? "Es. Parcheggio Montespluga" : s.role === "end" ? "Es. Stazione di Chiavenna" : "Nome"}
                    className="min-h-[36px] w-full bg-transparent text-[13px] font-semibold outline-none pointer-coarse:text-[16px] placeholder:font-normal placeholder:text-[color:var(--hmr-faint)]"
                  />
                  <input
                    value={s.note}
                    onChange={(e) => updateStop(i, { note: e.target.value })}
                    placeholder="Nota (orari, prenotazione, cosa comprare…)"
                    className="min-h-[36px] w-full bg-transparent text-[12px] text-[color:var(--hmr-muted)] outline-none pointer-coarse:text-[16px] placeholder:text-[color:var(--hmr-faint)]"
                  />
                  {s.role === "stop" && (s.overnight || SLEEP_KINDS.has(s.kind) || days > 1) ? (
                    <label className="flex min-h-[36px] cursor-pointer items-center gap-2 text-[12px] text-[color:var(--hmr-muted)]">
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-[color:var(--hmr-accent)]"
                        checked={s.overnight === true}
                        onChange={(e) => updateStop(i, { overnight: e.target.checked })}
                      />
                      Si dorme qui (fine tappa)
                    </label>
                  ) : null}
                </div>
                {s.role === "stop" ? (
                  <button type="button" onClick={() => removeStop(i)} className="ui-icon-btn" aria-label="Rimuovi sosta">
                    <Icon name="x" size={14} />
                  </button>
                ) : null}
              </li>
            );
          })}
        </ol>
        <p className="mt-2 text-[11.5px] text-[color:var(--hmr-faint)]">
          Aggiungi soste dalla mappa o dai Dintorni con “Aggiungi alla gita”: la traccia non cambia.
        </p>
        {onFindAlong ? (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {ALONG_SEARCH.map((a) => (
              <button key={a.id} type="button" className="ui-chip !text-[12px]" onClick={() => onFindAlong(a.id)}>
                <Icon name="search" size={13} />
                {a.label}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      <section>
        <h3 className="ui-eyebrow mb-2">Più giorni</h3>
        {days > 1 ? (
          <>
            <p className="mb-2 text-[12.5px]">
              <b>{days} giorni</b> · {days - 1} {days === 2 ? "notte" : "notti"} fuori
            </p>
            {stages.length > 1 ? <V2StageList stages={stages} startDate={draft.outing_date || null} /> : null}
            {!hasProfile ? (
              <p className="text-[11.5px] text-[color:var(--hmr-faint)]">Il profilo altimetrico non è disponibile: le tappe non hanno dislivello e tempi.</p>
            ) : null}
          </>
        ) : (
          <p className="text-[12px] text-[color:var(--hmr-muted)]">
            Gita di un giorno. Per una traversata segna “Si dorme qui” su un rifugio o bivacco tra le tappe, oppure dividi la
            traccia in giorni di impegno simile.
          </p>
        )}
        {hasProfile ? (
          <div className="mt-2 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={splitDays}
                onChange={(e) => setSplitDays(Number(e.target.value))}
                aria-label="Numero di giorni"
                className="ui-input w-auto min-w-[6.5rem]"
              >
                {[2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    {n} giorni
                  </option>
                ))}
              </select>
              <select
                value={maxSleepEleM}
                onChange={(e) => setMaxSleepEleM(Number(e.target.value))}
                aria-label="Quota massima pernotto"
                title="Evita di proporre pernotti troppo in alto"
                className="ui-input w-auto max-w-full"
              >
                <option value={1500}>Max notte 1500 m</option>
                <option value={1800}>Max notte 1800 m</option>
                <option value={2100}>Max notte 2100 m</option>
                <option value={2400}>Max notte 2400 m</option>
                <option value={0}>Nessun limite quota</option>
              </select>
              <button
                type="button"
                disabled={splitBusy}
                className="ui-btn ui-btn-sm"
                onClick={() => void splitEvenly()}
              >
                {splitBusy ? "Cerco ripari…" : days > 1 ? "Ridividi su ripari" : "Dividi su ripari"}
              </button>
            </div>
            {splitNote ? (
              <p className="text-[11.5px] text-[color:var(--hmr-warn)]">{splitNote}</p>
            ) : null}
          </div>
        ) : null}
      </section>

      {hasProfile ? (
        <section>
          <h3 className="ui-eyebrow mb-2">Rifornimenti e vie d&apos;uscita</h3>
          <V2SupplyPlan
            routeCoords={supplyCoords}
            profile={profile}
            activity={activity}
            startDate={draft.outing_date}
            startTime={draft.start_time}
            overnightKms={overnightKms}
            onFocus={onFocusStop}
            onAddStop={(c) =>
              addStop({
                kind: stopKindFromOutdoorKind(c.kind),
                name: c.name ?? c.kindLabel,
                lng: c.lng,
                lat: c.lat,
                overnight: false,
              })
            }
          />
        </section>
      ) : null}

      <section className="space-y-2">
        <h3 className="ui-eyebrow">Compagni</h3>
        <input
          value={participantsText}
          onChange={(e) => {
            setParticipantsText(e.target.value);
            patch({
              participants: e.target.value
                .split(/[,;\s]+/)
                .map((u) => u.trim().toLowerCase())
                .filter(Boolean),
            });
          }}
          placeholder="Username separati da virgola"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          className="ui-input w-full"
        />
        {groups.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {groups.map((g) => {
              const on = draft.group_ids.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  aria-pressed={on}
                  className="ui-chip !text-[12px]"
                  onClick={() =>
                    patch({ group_ids: on ? draft.group_ids.filter((id) => id !== g.id) : [...draft.group_ids, g.id] })
                  }
                >
                  <Icon name="users" size={13} />
                  {g.name}
                </button>
              );
            })}
          </div>
        ) : null}
      </section>

      <section className="space-y-2">
        <h3 className="ui-eyebrow">Note logistiche</h3>
        <textarea
          value={draft.notes}
          onChange={(e) => patch({ notes: e.target.value })}
          rows={3}
          placeholder="Materiale, auto condivise, piano B, orario di rientro…"
          className="ui-input w-full !min-h-[72px] !py-2"
        />
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[12.5px] text-[color:var(--hmr-muted)]">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-[color:var(--hmr-accent)]"
            checked={draft.visibility === "public"}
            onChange={(e) => patch({ visibility: e.target.checked ? "public" : "participants" })}
          />
          Gita pubblica (altrimenti solo compagni e gruppi)
        </label>
      </section>

      {api.error ? <p className="text-[12px] text-[color:var(--hmr-danger)]">{api.error}</p> : null}
    </div>
  );
}
