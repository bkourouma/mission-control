import { createHash, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/lib/env";
import { HttpError } from "@/lib/http";

/** Comparaison en temps constant (empêche de deviner un secret caractère par caractère via le temps de réponse). */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Protection CSRF : une requête qui MODIFIE des données et vient d'un autre site (Origin ≠ Host)
 * est refusée — les navigateurs joignent automatiquement le cookie de session, on ne peut donc pas s'y fier seul (le cookie est aussi SameSite=Lax).
 */
export function isSameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin) return true; // appel serveur-à-serveur (curl, OpenClaw) ou navigation classique
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  try {
    return !!host && new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Exige `Authorization: Bearer <AGENT_TOKEN>` (agent OpenClaw : /api/agent/*). Jeton distinct de INGEST_TOKEN. */
export function requireAgentToken(req: Request): void {
  const expected = getEnv().AGENT_TOKEN;
  if (!expected) throw new HttpError(503, "AGENT_TOKEN n'est pas configuré côté serveur.");
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !safeEqual(token, expected)) throw new HttpError(401, "Jeton d'agent invalide.");
}

/** Exige `Authorization: Bearer <INGEST_TOKEN>` (webhooks entrants : OpenClaw, WhatsApp). */
export function requireIngestToken(req: Request): void {
  const expected = getEnv().INGEST_TOKEN;
  if (!expected) throw new HttpError(503, "INGEST_TOKEN n'est pas configuré côté serveur.");
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token || !safeEqual(token, expected)) throw new HttpError(401, "Jeton d'ingestion invalide.");
}
