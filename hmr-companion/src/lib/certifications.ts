/**
 * Persone certificate: professionisti e titolati la cui qualifica e' stata verificata a mano da un admin.
 * Modulo puro (nessun accesso a db/fs): tipi, etichette, validazione, regole di stato e scadenza.
 *
 * Nota: in Italia l'albo delle guide alpine e' tenuto dai Collegi regionali (legge 6/1989) e non esiste
 * una banca dati nazionale online: la verifica e' manuale (numero d'iscrizione, collegio, tesserino).
 */

export const CERT_KINDS = [
  "guida_alpina",
  "aspirante_guida",
  "accompagnatore_media_montagna",
  "gae",
  "maestro_sci",
  "istruttore_cai",
  "istruttore_arrampicata",
  "altro",
] as const;
export type CertKind = (typeof CERT_KINDS)[number];

export const CERT_KIND_LABELS: Record<CertKind, string> = {
  guida_alpina: "Guida alpina (UIAGM/IFMGA)",
  aspirante_guida: "Aspirante guida alpina",
  accompagnatore_media_montagna: "Accompagnatore di media montagna",
  gae: "Guida escursionistica ambientale (GAE)",
  maestro_sci: "Maestro di sci",
  istruttore_cai: "Istruttore / accompagnatore CAI",
  istruttore_arrampicata: "Istruttore arrampicata (FASI)",
  altro: "Altro titolo",
};

/** Etichetta corta per il badge. */
export const CERT_KIND_SHORT: Record<CertKind, string> = {
  guida_alpina: "Guida alpina",
  aspirante_guida: "Aspirante guida",
  accompagnatore_media_montagna: "Acc. media montagna",
  gae: "Guida GAE",
  maestro_sci: "Maestro di sci",
  istruttore_cai: "CAI",
  istruttore_arrampicata: "Istr. arrampicata",
  altro: "Titolo verificato",
};

export const CERT_ISSUER_HINT: Record<CertKind, string> = {
  guida_alpina: "Collegio regionale delle guide alpine",
  aspirante_guida: "Collegio regionale delle guide alpine",
  accompagnatore_media_montagna: "Collegio regionale delle guide alpine",
  gae: "Associazione / albo regionale",
  maestro_sci: "Collegio regionale dei maestri di sci",
  istruttore_cai: "Sezione CAI / Scuola / Commissione",
  istruttore_arrampicata: "FASI / ente",
  altro: "Ente che ha rilasciato il titolo",
};

export const CAI_TITLES = ["AE", "ASE", "AAG", "IA", "INA", "IAL", "INAL", "ISA", "INSA", "ISBA", "ISFE", "INSFE", "ONC", "ONV", "altro"] as const;
export type CaiTitle = (typeof CAI_TITLES)[number];

export const SKI_DISCIPLINES = ["alpino", "fondo", "snowboard"] as const;
export type SkiDiscipline = (typeof SKI_DISCIPLINES)[number];

export const CERT_STATUSES = ["pending", "approved", "rejected", "revoked"] as const;
export type CertStatus = (typeof CERT_STATUSES)[number];

export const CERT_STATUS_LABELS: Record<CertStatus | "expired", string> = {
  pending: "In verifica",
  approved: "Verificato",
  rejected: "Rifiutato",
  revoked: "Revocato",
  expired: "Scaduto",
};

export const MAX_PENDING_PER_USER = 3;
export const MAX_DOC_BYTES = 8 * 1024 * 1024;
export const MAX_BADGE_USERNAMES = 100;

export type CertInput = {
  kind: string;
  cai_title?: string | null;
  discipline?: string | null;
  title_label?: string | null;
  issuer: string;
  region: string;
  license_number: string;
  valid_until?: string | null;
};

export type ValidCert = {
  kind: CertKind;
  cai_title: CaiTitle | null;
  title_label: string;
  issuer: string;
  region: string;
  license_number: string;
  valid_until: string | null;
};

export function isCertKind(v: unknown): v is CertKind {
  return typeof v === "string" && (CERT_KINDS as readonly string[]).includes(v);
}

/** Toglie caratteri di controllo e comprime gli spazi. */
export function cleanText(v: unknown): string {
  if (typeof v !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

/** Data YYYY-MM-DD valida (calendario reale) oppure null. */
export function parseDateOnly(v: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  if (new Date(t).toISOString().slice(0, 10) !== v) return null;
  return t;
}

/** Etichetta completa del titolo (es. "Maestro di sci alpino", "INSA CAI"). */
export function buildTitleLabel(kind: CertKind, opts: { cai_title?: string | null; discipline?: string | null; custom?: string | null }): string {
  if (kind === "maestro_sci") {
    const d = opts.discipline && (SKI_DISCIPLINES as readonly string[]).includes(opts.discipline) ? ` ${opts.discipline}` : "";
    return `Maestro di sci${d}`;
  }
  if (kind === "istruttore_cai") {
    const t = opts.cai_title && opts.cai_title !== "altro" ? opts.cai_title : "";
    return t ? `${t} CAI` : "Titolato CAI";
  }
  if (kind === "altro") return cleanText(opts.custom) || CERT_KIND_LABELS.altro;
  return CERT_KIND_LABELS[kind];
}

export function validateCertificationInput(
  input: CertInput,
  now = Date.now(),
): { ok: true; value: ValidCert } | { ok: false; error: string } {
  if (!isCertKind(input.kind)) return { ok: false, error: "Tipo di titolo non valido" };
  const kind = input.kind;

  let cai_title: CaiTitle | null = null;
  if (kind === "istruttore_cai") {
    const t = cleanText(input.cai_title);
    if (!(CAI_TITLES as readonly string[]).includes(t)) return { ok: false, error: "Seleziona la sigla del titolo CAI" };
    cai_title = t as CaiTitle;
  }
  if (kind === "maestro_sci") {
    const d = cleanText(input.discipline);
    if (!(SKI_DISCIPLINES as readonly string[]).includes(d)) return { ok: false, error: "Seleziona la disciplina (alpino, fondo, snowboard)" };
  }
  const custom = cleanText(input.title_label);
  if (kind === "altro" && (custom.length < 3 || custom.length > 60)) return { ok: false, error: "Descrivi il titolo (3-60 caratteri)" };

  const issuer = cleanText(input.issuer);
  if (issuer.length < 2 || issuer.length > 100) return { ok: false, error: "Indica l'ente o il collegio (2-100 caratteri)" };
  const region = cleanText(input.region);
  if (region.length < 2 || region.length > 60) return { ok: false, error: "Indica la regione (2-60 caratteri)" };
  const license_number = cleanText(input.license_number);
  if (license_number.length < 1 || license_number.length > 40) return { ok: false, error: "Indica il numero di iscrizione (max 40 caratteri)" };

  let valid_until: string | null = null;
  const vu = cleanText(input.valid_until);
  if (vu) {
    const t = parseDateOnly(vu);
    if (t === null) return { ok: false, error: "Data di scadenza non valida" };
    if (t + 86_400_000 <= now) return { ok: false, error: "Il titolo risulta gia' scaduto" };
    if (t > now + 15 * 365 * 86_400_000) return { ok: false, error: "Data di scadenza troppo lontana" };
    valid_until = vu;
  }

  return {
    ok: true,
    value: {
      kind,
      cai_title,
      title_label: buildTitleLabel(kind, { cai_title, discipline: input.discipline, custom }),
      issuer,
      region,
      license_number,
      valid_until,
    },
  };
}

export type CertLike = { status: string; valid_until: string | null };

/** Il titolo e' scaduto dalla fine del giorno indicato in poi. */
export function isExpired(valid_until: string | null | undefined, now = Date.now()): boolean {
  if (!valid_until) return false;
  const t = parseDateOnly(valid_until);
  if (t === null) return false;
  return now >= t + 86_400_000;
}

/** Stato effettivo: un titolo approvato ma scaduto diventa "expired". */
export function effectiveStatus(c: CertLike, now = Date.now()): CertStatus | "expired" {
  const s = (CERT_STATUSES as readonly string[]).includes(c.status) ? (c.status as CertStatus) : "rejected";
  if (s === "approved" && isExpired(c.valid_until, now)) return "expired";
  return s;
}

/** Il badge si mostra solo per titoli approvati e non scaduti. */
export function isBadgeVisible(c: CertLike, now = Date.now()): boolean {
  return effectiveStatus(c, now) === "approved";
}

export type ReviewAction = "approve" | "reject" | "revoke";

/** Transizioni ammesse: approva/rifiuta solo da pending; revoca solo da approved. */
export function canReview(status: string, action: ReviewAction): boolean {
  if (action === "revoke") return status === "approved";
  return status === "pending";
}

export function validateReviewNote(action: ReviewAction, note: unknown): { ok: true; note: string } | { ok: false; error: string } {
  const n = cleanText(note);
  if (n.length > 300) return { ok: false, error: "Nota troppo lunga (max 300 caratteri)" };
  if (action === "reject" && n.length < 3) return { ok: false, error: "Indica il motivo del rifiuto" };
  return { ok: true, note: n };
}

export function formatDateIt(ms: number | string | null | undefined): string {
  if (ms == null || ms === "") return "";
  const d = typeof ms === "string" ? new Date(`${ms}T00:00:00Z`) : new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

/** Tooltip del badge: cosa e' stato verificato e quando. */
export function verifiedTooltip(titleLabel: string, reviewedAt: number | null, validUntil: string | null): string {
  const when = reviewedAt ? ` il ${formatDateIt(reviewedAt)}` : "";
  const until = validUntil ? ` - valido fino al ${formatDateIt(validUntil)}` : "";
  return `Titolo verificato da Amaro Explore${when}: ${titleLabel}${until}`;
}

export type CertBadgeInfo = {
  kind: CertKind;
  short: string;
  title_label: string;
  reviewed_at: number | null;
  valid_until: string | null;
};

export type PublicCert = {
  id: string;
  kind: CertKind;
  title_label: string;
  issuer: string;
  region: string;
  reviewed_at: number | null;
  valid_until: string | null;
};

/** Etichetta corta del badge (es. "INSA CAI"). */
export function shortBadgeLabel(kind: CertKind, cai_title: string | null): string {
  if (kind === "istruttore_cai") return cai_title && cai_title !== "altro" ? `${cai_title} CAI` : "CAI";
  return CERT_KIND_SHORT[kind];
}

/** Icona del badge (nome di Icon). */
export function certIconName(kind: CertKind): "shield" | "mountain" | "snow" | "compass" | "trophy" {
  switch (kind) {
    case "guida_alpina":
    case "aspirante_guida":
      return "mountain";
    case "maestro_sci":
      return "snow";
    case "accompagnatore_media_montagna":
    case "gae":
      return "compass";
    case "istruttore_arrampicata":
      return "trophy";
    default:
      return "shield";
  }
}

/** Primo titolo "piu' importante" tra piu' badge (ordine di CERT_KINDS). */
export function primaryBadge<T extends { kind: CertKind }>(list: T[]): T | null {
  if (!list.length) return null;
  return [...list].sort((a, b) => CERT_KINDS.indexOf(a.kind) - CERT_KINDS.indexOf(b.kind))[0];
}

/* ---------- File del tesserino ---------- */

export type DocType = { mime: string; ext: string };

/** Riconosce il tipo dai magic bytes (non si fida del MIME dichiarato). */
export function detectDocType(buf: Uint8Array): DocType | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return { mime: "image/png", ext: "png" };
  }
  const ascii = (from: number, to: number) => String.fromCharCode(...buf.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (ascii(0, 5) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  return null;
}

export function validateDocBytes(buf: Uint8Array): { ok: true; type: DocType } | { ok: false; error: string } {
  if (buf.length > MAX_DOC_BYTES) return { ok: false, error: "File troppo grande (max 8 MB)" };
  const type = detectDocType(buf);
  if (!type) return { ok: false, error: "Formato non supportato: usa JPEG, PNG, WebP o PDF" };
  return { ok: true, type };
}

/** Lo stored document_path e' solo "<uuid>.<ext>". */
export function isSafeDocName(name: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/.test(name);
}

export function docMimeFromName(name: string): string {
  if (name.endsWith(".png")) return "image/png";
  if (name.endsWith(".webp")) return "image/webp";
  if (name.endsWith(".pdf")) return "application/pdf";
  return "image/jpeg";
}
