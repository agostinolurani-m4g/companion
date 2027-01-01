import crypto from "node:crypto";
import { cookies } from "next/headers";
import {
  deleteAuthSessionById,
  deleteAuthSessionsForUser,
  getAppUser,
  getAuthSessionByTokenHash,
  hashAppPassword,
  insertAuthSession,
  pruneAuthSessions,
} from "@/lib/db";

export const AUTH_COOKIE_NAME = "hmr_auth_session";
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function hashPassword(password: string): string {
  return hashAppPassword(password);
}

function timingSafeEqualHex(a: string, b: string): boolean {
  try {
    const ha = Buffer.from(a, "hex");
    const hb = Buffer.from(b, "hex");
    if (ha.length !== hb.length) return false;
    return crypto.timingSafeEqual(ha, hb);
  } catch {
    return false;
  }
}

export function isKnownHmrUser(identity: string): boolean {
  const u = normalizeUsername(identity);
  if (u === "") return false;
  return getAppUser(u)?.active === 1;
}

export function verifyPasswordLogin(username: string, password: string): boolean {
  const row = getAppUser(username);
  if (row?.active !== 1) return false;
  return timingSafeEqualHex(row.password_hash, hashPassword(password));
}

export function createOpaqueToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function createSessionExpiry(now: number): number {
  return now + SESSION_TTL_MS;
}

/** @deprecated session identity is username; kept for cookie email column compatibility */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createSessionForEmail(email: string, now: number): { token: string; expiresAt: number } {
  const token = createOpaqueToken();
  const expiresAt = createSessionExpiry(now);
  insertAuthSession({
    id: crypto.randomUUID(),
    email: normalizeEmail(email),
    token_hash: hashToken(token),
    created_at: now,
    expires_at: expiresAt,
  });
  return { token, expiresAt };
}

export async function getCurrentSessionEmail(): Promise<string | null> {
  const store = await cookies();
  const token = store.get(AUTH_COOKIE_NAME)?.value;
  if (!token) return null;
  const now = Date.now();
  pruneAuthSessions(now);
  const session = getAuthSessionByTokenHash(hashToken(token));
  if (!session || session.expires_at <= now) {
    if (session) deleteAuthSessionById(session.id);
    return null;
  }
  if (!isKnownHmrUser(session.email)) {
    deleteAuthSessionById(session.id);
    return null;
  }
  return session.email;
}

/** Dopo un cambio password: disconnette l'utente ovunque, tranne dalla sessione di chi sta facendo la richiesta. */
export async function revokeSessionsAfterPasswordChange(username: string): Promise<void> {
  const token = (await cookies()).get(AUTH_COOKIE_NAME)?.value;
  deleteAuthSessionsForUser(normalizeUsername(username), token ? hashToken(token) : null);
}

export async function requireAuthenticated(): Promise<{ email: string } | null> {
  const email = await getCurrentSessionEmail();
  if (!email) return null;
  return { email };
}

export function isAdminUser(username: string): boolean {
  const row = getAppUser(username);
  return row?.active === 1 && row.role === "admin";
}

/** La v2 è aperta a tutti gli utenti registrati e attivi (il nome resta dai tempi della beta). */
export function isV2BetaUser(username: string): boolean {
  return isKnownHmrUser(username);
}

export async function requireAdmin(): Promise<{ email: string } | null> {
  const auth = await requireAuthenticated();
  if (!auth || !isAdminUser(auth.email)) return null;
  return auth;
}

export async function requireV2Beta(): Promise<{ email: string } | null> {
  const auth = await requireAuthenticated();
  if (!auth || !isV2BetaUser(auth.email)) return null;
  return auth;
}
