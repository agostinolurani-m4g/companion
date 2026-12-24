"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ProfileLevel } from "@/lib/db";
import { avatarUrl } from "@/lib/social-labels";
import { useConfirm } from "@/components/v2/ui/ConfirmDialog";
import Skeleton from "@/components/v2/ui/Skeleton";
import V2ReportButton from "@/components/v2/V2ReportButton";
import V2CertBadge, { V2VerifiedTitles } from "@/components/v2/V2CertBadge";
import { timeAgoIt } from "@/lib/feed/pure";
import { FEATURES } from "@/lib/features";
import { V2NotificationsList } from "@/components/v2/V2Notifications";

type Props = {
  username: string;
  isAdmin?: boolean;
};

type Profile = {
  username: string;
  display_name: string;
  bio: string;
  avatar_path: string | null;
  home_area: string;
  level: ProfileLevel;
  level_label: string;
  trust_score: number;
  trust_tier: string;
  trust_tier_label: string;
  followers: number;
  following: number;
  public_routes: number;
  stats?: {
    total_km: number;
    total_elev_gain_m: number;
    outings_count: number;
    photos_count: number;
    reports_verified: number;
    confirmations_received: number;
  };
};

type RouteItem = {
  id: string;
  name: string;
  activity: string;
  length_km: number;
  elev_gain_m: number;
};

type PhotoItem = {
  id: string;
  caption: string;
  url?: string;
  photo_path: string;
};

type ActivityItem = {
  id: string;
  title: string;
  subtitle: string;
  at: number;
  href: string;
  distance_km: number | null;
  elev_gain_m: number | null;
};

type FollowUser = { username: string; display_name: string };

const LEVELS: { value: ProfileLevel; label: string }[] = [
  { value: "beginner", label: "Principiante" },
  { value: "intermediate", label: "Intermedio" },
  { value: "advanced", label: "Avanzato" },
  { value: "expert", label: "Esperto" },
];

function Avatar({ profile }: { profile: Profile }) {
  const src = avatarUrl(profile.avatar_path);
  if (src) {
    return (
      <img
        src={src}
        alt=""
        className="h-20 w-20 shrink-0 rounded-full border-2 border-[color:var(--hmr-border)] object-cover"
      />
    );
  }
  const initial = (profile.display_name || profile.username).charAt(0).toUpperCase();
  return (
    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full border-2 border-[color:var(--hmr-border)] bg-[color:var(--hmr-elev)] text-2xl font-semibold text-[color:var(--hmr-accent)]">
      {initial}
    </div>
  );
}

export default function V2Profile({ username, isAdmin = false }: Props) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [routes, setRoutes] = useState<RouteItem[]>([]);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [stats, setStats] = useState<Profile["stats"] | null>(null);
  const [followList, setFollowList] = useState<FollowUser[] | null>(null);
  const [followListKind, setFollowListKind] = useState<"followers" | "following" | null>(null);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [blocked, setBlocked] = useState<{ username: string; display_name: string }[] | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [isSelf, setIsSelf] = useState(false);
  const [isFollowing, setIsFollowing] = useState(false);
  const [busy, setBusy] = useState(true);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({
    display_name: "",
    bio: "",
    home_area: "",
    level: "intermediate" as ProfileLevel,
    gender: "" as "" | "f" | "m" | "x",
  });

  const blockUser = async () => {
    if (!profile) return;
    const ok = await confirm({
      title: `Bloccare ${profile.display_name || profile.username}?`,
      message: "Non vedrete più contenuti, commenti e notifiche l'uno dell'altro.",
      confirmLabel: "Blocca",
      danger: true,
    });
    if (ok !== true) return;
    try {
      const r = await fetch("/api/v2/moderation/block", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: profile.username }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Blocco non riuscito");
      router.push("/v2/feed");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const loadBlocked = async () => {
    try {
      const r = await fetch("/api/v2/moderation/block");
      const d = (await r.json().catch(() => ({}))) as { error?: string; blocked?: { username: string; display_name: string }[] };
      if (!r.ok) throw new Error(d.error ?? "Elenco utenti bloccati non caricato");
      setBlocked(d.blocked ?? []);
    } catch (e) {
      setBlocked([]);
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const unblock = async (u: string) => {
    try {
      const r = await fetch(`/api/v2/moderation/block?username=${encodeURIComponent(u)}`, { method: "DELETE" });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error ?? "Sblocco non riuscito");
      }
      setBlocked((b) => b?.filter((x) => x.username !== u) ?? b);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const load = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/v2/profile/${encodeURIComponent(username)}`);
      const data = (await res.json()) as {
        error?: string;
        profile?: Profile;
        routes?: RouteItem[];
        photos?: PhotoItem[];
        stats?: Profile["stats"];
        activity?: ActivityItem[];
        is_self?: boolean;
        is_following?: boolean;
      };
      if (!res.ok) throw new Error(data.error ?? "Caricamento fallito");
      setProfile(data.profile ?? null);
      setRoutes(data.routes ?? []);
      setPhotos(
        (data.photos ?? []).map((p) => ({
          ...p,
          url: p.url ?? `/api/field-photo?path=${encodeURIComponent(p.photo_path)}`,
        })),
      );
      setStats(data.stats ?? data.profile?.stats ?? null);
      setActivity(data.activity ?? []);
      setIsSelf(!!data.is_self);
      setIsFollowing(!!data.is_following);
      if (data.profile) {
        let gender: "" | "f" | "m" | "x" = "";
        if (data.is_self) {
          const ownRes = await fetch("/api/v2/profile");
          if (!ownRes.ok) throw new Error("Impostazioni del profilo non caricate");
          const own = (await ownRes.json()) as { profile?: { gender?: "" | "f" | "m" | "x" } } | null;
          gender = own?.profile?.gender ?? "";
        }
        setForm({
          display_name: data.profile.display_name,
          bio: data.profile.bio,
          home_area: data.profile.home_area,
          level: data.profile.level,
          gender,
        });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [username]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleFollow = async () => {
    if (!profile) return;
    try {
      const method = isFollowing ? "DELETE" : "POST";
      const res = await fetch(`/api/v2/follow/${encodeURIComponent(profile.username)}`, { method });
      const data = (await res.json()) as { error?: string; followers?: number };
      if (!res.ok) throw new Error(data.error ?? "Operazione fallita");
      setIsFollowing(!isFollowing);
      setProfile((p) => (p ? { ...p, followers: data.followers ?? p.followers } : p));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveProfile = async () => {
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch("/api/v2/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await res.json()) as { error?: string; profile?: Profile };
      if (!res.ok) throw new Error(data.error ?? "Salvataggio fallito");
      setProfile(data.profile ?? null);
      setEditing(false);
      router.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const loadFollowList = async (kind: "followers" | "following") => {
    try {
      const res = await fetch(`/api/v2/follow/${encodeURIComponent(username)}?list=${kind}`);
      const data = (await res.json()) as { error?: string; users?: FollowUser[] };
      if (!res.ok) throw new Error(data.error ?? "Elenco non caricato");
      setFollowList(data.users ?? []);
      setFollowListKind(kind);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const routeHref = (activity: string, id: string) =>
    activity === "ski"
      ? `/v2/scialpinismo?route=${encodeURIComponent(id)}`
      : `/v2/plan?route=${encodeURIComponent(id)}`;

  const uploadAvatar = async (file: File) => {
    setErr(null);
    const fd = new FormData();
    fd.append("file", file);
    try {
      const res = await fetch("/api/v2/profile/avatar", { method: "POST", body: fd });
      const data = (await res.json()) as { error?: string; profile?: Profile };
      if (!res.ok) throw new Error(data.error ?? "Upload fallito");
      setProfile(data.profile ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  if (busy) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="p-4">
          <Skeleton rows={4} />
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <p className="p-4 text-sm text-[color:var(--hmr-danger)]">{err ?? "Profilo non trovato"}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto overscroll-contain">
      <div className="mx-auto w-full max-w-3xl flex-1 p-4">
        <div className="hmr-panel flex flex-col gap-4 rounded-lg border border-[color:var(--hmr-border)]/80 p-4 sm:flex-row sm:items-start sm:p-5">
          <div className="flex flex-col items-center gap-2">
            <Avatar profile={profile} />
            {isSelf ? (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void uploadAvatar(f);
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center px-2 text-[13px] text-[color:var(--hmr-accent)]"
                >
                  Cambia foto
                </button>
              </>
            ) : null}
          </div>

          <div className="min-w-0 flex-1">
            <h1 className="break-words text-xl font-semibold">{profile.display_name} <V2CertBadge username={profile.username} size="md" /></h1>
            <p className="break-all text-sm text-[color:var(--hmr-muted)]">@{profile.username}</p>
            {profile.home_area ? (
              <p className="mt-1 text-sm text-[color:var(--hmr-muted)]">📍 {profile.home_area}</p>
            ) : null}
            <span className="mt-2 inline-block rounded-full bg-[color:var(--hmr-accent)]/15 px-2.5 py-0.5 text-[12px] text-[color:var(--hmr-accent)]">
              {profile.level_label}
            </span>
            <span className="ml-2 mt-2 inline-block rounded-full bg-[color:var(--hmr-safe)]/15 px-2.5 py-0.5 text-[12px] text-[color:var(--hmr-safe)]">
              {profile.trust_tier_label}
            </span>
            {profile.bio ? (
              <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-[color:var(--hmr-text)]">{profile.bio}</p>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-x-4 text-sm tabular-nums">
              <button type="button" onClick={() => void loadFollowList("followers")} className="min-h-[44px] hover:text-[color:var(--hmr-accent)]">
                <strong>{profile.followers}</strong>{" "}
                <span className="text-[color:var(--hmr-muted)]">follower</span>
              </button>
              <button type="button" onClick={() => void loadFollowList("following")} className="min-h-[44px] hover:text-[color:var(--hmr-accent)]">
                <strong>{profile.following}</strong>{" "}
                <span className="text-[color:var(--hmr-muted)]">seguiti</span>
              </button>
              <span>
                <strong>{profile.public_routes}</strong>{" "}
                <span className="text-[color:var(--hmr-muted)]">percorsi pubblici</span>
              </span>
            </div>

            {stats ? (
              <div className="mt-3 grid grid-cols-2 gap-2 text-[12px] tabular-nums sm:grid-cols-4">
                <div className="rounded-lg bg-[color:var(--hmr-elev)]/50 px-2.5 py-2">
                  <strong>{stats.total_km.toFixed(0)}</strong> km
                </div>
                <div className="rounded-lg bg-[color:var(--hmr-elev)]/50 px-2.5 py-2">
                  <strong>{stats.outings_count}</strong> gite
                </div>
                <div className="rounded-lg bg-[color:var(--hmr-elev)]/50 px-2.5 py-2">
                  <strong>{stats.photos_count}</strong> foto
                </div>
                <div className="rounded-lg bg-[color:var(--hmr-elev)]/50 px-2.5 py-2">
                  <strong>{stats.reports_verified}</strong> segnal. verif.
                </div>
              </div>
            ) : null}

            {followList && followListKind ? (
              <div className="mt-3 rounded-lg border border-[color:var(--hmr-border)]/60 p-2">
                <p className="text-[11px] font-medium uppercase text-[color:var(--hmr-muted)]">
                  {followListKind === "followers" ? "Follower" : "Seguiti"}
                </p>
                <ul className="mt-1 max-h-[40dvh] overflow-y-auto overscroll-contain">
                  {followList.map((u) => (
                    <li key={u.username}>
                      <Link href={`/v2/u/${encodeURIComponent(u.username)}`} className="flex min-h-[44px] items-center truncate text-[13px] hover:text-[color:var(--hmr-accent)] active:text-[color:var(--hmr-accent)]">
                        {u.display_name || u.username}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap gap-2">
              {isSelf ? (
                <>
                  <Link href="/v2/me" className="ui-btn ui-btn-primary min-h-[44px]">
                    Il mio hub
                  </Link>
                  <button
                    type="button"
                    onClick={() => setEditing((v) => !v)}
                    className="ui-btn min-h-[44px]"
                  >
                    {editing ? "Annulla" : "Modifica profilo"}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void toggleFollow()}
                    className={
                      isFollowing
                        ? "min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] px-3 text-[13px]"
                        : "min-h-[44px] rounded-lg bg-[color:var(--hmr-accent)] px-3 text-[13px] font-medium text-[color:var(--hmr-bg)]"
                    }
                  >
                    {isFollowing ? "Non seguire più" : "Segui"}
                  </button>
                  <button type="button" onClick={() => void blockUser()} className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] px-3 text-[13px] text-[color:var(--hmr-danger)]">
                    Blocca
                  </button>
                  <span className="inline-flex min-h-[44px] items-center">
                    <V2ReportButton targetType="user" targetId={profile.username} label="Segnala utente" className="text-[12px] text-[color:var(--hmr-muted)] underline" />
                  </span>
                  <Link
                    href={`/v2/groups?invite=${encodeURIComponent(profile.username)}`}
                    className="inline-flex min-h-[44px] items-center rounded-lg border border-[color:var(--hmr-border)] px-3 text-[13px] text-[color:var(--hmr-accent)]"
                  >
                    Invita in un gruppo
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>

        {editing && isSelf ? (
          <div className="mt-4 hmr-panel rounded-lg border border-[color:var(--hmr-border)]/80 p-4">
            <h2 className="text-sm font-medium">Modifica profilo</h2>
            <div className="mt-3 grid gap-3">
              <label className="grid gap-1 text-[12px]">
                Nome visualizzato
                <input
                  value={form.display_name}
                  autoComplete="name"
                  enterKeyHint="next"
                  onChange={(e) => setForm((f) => ({ ...f, display_name: e.target.value }))}
                  className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                />
              </label>
              <label className="grid gap-1 text-[12px]">
                Bio
                <textarea
                  value={form.bio}
                  onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
                  rows={3}
                  className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                />
              </label>
              <label className="grid gap-1 text-[12px]">
                Zona / area
                <input
                  value={form.home_area}
                  onChange={(e) => setForm((f) => ({ ...f, home_area: e.target.value }))}
                  placeholder="es. Valchiavenna"
                  autoComplete="address-level2"
                  enterKeyHint="done"
                  className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                />
              </label>
              <label className="grid gap-1 text-[12px]">
                Livello
                <select
                  value={form.level}
                  onChange={(e) => setForm((f) => ({ ...f, level: e.target.value as ProfileLevel }))}
                  className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                >
                  {LEVELS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              {FEATURES.segments ? (
                <label className="grid gap-1 text-[12px]">
                  Classifiche dei segmenti (facoltativo)
                  <select
                    value={form.gender}
                    onChange={(e) => setForm((f) => ({ ...f, gender: e.target.value as typeof f.gender }))}
                    className="min-h-[44px] rounded-lg border border-[color:var(--hmr-border)] bg-transparent px-3 py-2 text-base"
                  >
                    <option value="">Non dichiarato</option>
                    <option value="f">Donne</option>
                    <option value="m">Uomini</option>
                    <option value="x">Non binario</option>
                  </select>
                  <span className="text-[12px] text-[color:var(--hmr-muted)]">
                    Serve solo a filtrare le classifiche dei segmenti; non compare sul profilo.
                  </span>
                </label>
              ) : null}
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveProfile()}
                className="ui-btn ui-btn-primary min-h-[44px] disabled:opacity-50"
              >
                {saving ? "Salvo…" : "Salva"}
              </button>
              {err ? <p role="alert" className="text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
            </div>
          </div>
        ) : null}

        {isSelf ? (
          <details className="mt-4 hmr-panel rounded-lg border border-[color:var(--hmr-border)]/80 lg:hidden">
            <summary className="min-h-[44px] cursor-pointer px-4 py-3 text-sm font-medium">Notifiche</summary>
            <V2NotificationsList />
          </details>
        ) : null}

        {isSelf ? (
          <details className="mt-4 hmr-panel rounded-lg border border-[color:var(--hmr-border)]/80" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && blocked == null && void loadBlocked()}>
            <summary className="min-h-[44px] cursor-pointer px-4 py-3 text-sm font-medium">Utenti bloccati</summary>
            <div className="px-4 pb-3 text-[13px]">
              {blocked == null ? (
                <Skeleton rows={2} />
              ) : !blocked.length ? (
                <p className="text-[color:var(--hmr-muted)]">Nessun utente bloccato. Puoi bloccare qualcuno dal suo profilo.</p>
              ) : (
                <ul className="divide-y divide-[color:var(--hmr-border)]">
                  {blocked.map((b) => (
                    <li key={b.username} className="flex min-h-[44px] items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{b.display_name || b.username}</span>
                      <button type="button" onClick={() => void unblock(b.username)} className="ui-btn ui-btn-sm min-h-[44px]">
                        Sblocca
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        ) : null}

        <div className="mt-6">
          <V2VerifiedTitles username={profile.username} />
          <h2 className="text-sm font-medium">Attività recenti</h2>
          {activity.length === 0 ? (
            <p className="ui-card mt-3 p-3.5 text-[13px] text-[color:var(--hmr-muted)]">
              {isSelf ? "Quando segni una gita come fatta, compare qui." : "Nessuna uscita condivisa con te per ora."}
            </p>
          ) : (
            <ul className="mt-3 grid gap-2">
              {activity.map((a) => (
                <li key={a.id}>
                  <Link href={a.href} className="hmr-panel block rounded-xl border border-[color:var(--hmr-border)]/60 p-3 text-sm hover:border-[color:var(--hmr-accent)]/40">
                    <span className="break-words font-medium">{a.title}</span>
                    <span className="ml-2 text-[12px] tabular-nums text-[color:var(--hmr-muted)]">
                      {[a.distance_km ? `${a.distance_km.toFixed(1)} km` : "", a.elev_gain_m ? `+${Math.round(a.elev_gain_m)} m` : "", timeAgoIt(a.at)].filter(Boolean).join(" · ")}
                    </span>
                    {a.subtitle ? <span className="mt-0.5 line-clamp-2 block text-[12px] text-[color:var(--hmr-muted)]">{a.subtitle}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        {routes.length > 0 ? (
          <div className="mt-6">
            <h2 className="text-sm font-medium">Percorsi pubblici</h2>
            <ul className="mt-3 grid gap-2">
              {routes.map((r) => (
                <li key={r.id}>
                  <Link
                    href={routeHref(r.activity, r.id)}
                    className="hmr-panel block rounded-xl border border-[color:var(--hmr-border)]/60 p-3 text-sm hover:border-[color:var(--hmr-accent)]/40"
                  >
                    <span className="break-words font-medium">{r.name}</span>
                    <span className="ml-2 text-[12px] tabular-nums text-[color:var(--hmr-muted)]">
                      {r.length_km.toFixed(1)} km · +{Math.round(r.elev_gain_m)} m
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {photos.length > 0 ? (
          <div className="mt-6">
            <h2 className="text-sm font-medium">Foto</h2>
            <div className="mt-3 grid grid-cols-3 gap-2">
              {photos.map((p) => (
                <div key={p.id} className="overflow-hidden rounded-lg border border-[color:var(--hmr-border)]/60">
                  {p.url ? <img src={p.url} alt="" loading="lazy" className="aspect-square w-full object-cover" /> : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {err && !editing ? <p role="alert" className="mt-4 text-[12px] text-[color:var(--hmr-danger)]">{err}</p> : null}
        {confirmDialog}
      </div>
    </div>
  );
}
