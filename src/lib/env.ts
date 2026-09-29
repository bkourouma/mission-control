import { z } from "zod";

/**
 * Variables d'environnement, validées à la première lecture (pas à l'import) pour que
 * `next build` fonctionne sans .env. Les valeurs vides (`FOO=`) sont traitées comme absentes.
 */
const schema = z.object({
  DATABASE_URL: z.string().default("file:./data/mission-control.db"),
  ENCRYPTION_KEY: z.string().optional(),
  DASHBOARD_PASSWORD: z.string().optional(),
  INGEST_TOKEN: z.string().optional(),
  APP_URL: z.string().default("http://localhost:3000"),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(15).default(60),
  INITIAL_SYNC_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  INITIAL_SYNC_MAX_MESSAGES: z.coerce.number().int().min(10).max(2000).default(200),
  VIP_SENDERS: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function getEnv(): Env {
  if (cached) return cached;
  const raw = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== undefined && v !== ""),
  );
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Configuration .env invalide — ${details}`);
  }
  cached = parsed.data;
  return cached;
}

/** Liste des expéditeurs/domaines VIP (en minuscules). Un domaine s'écrit « @exemple.com ». */
export function getVipSenders(): string[] {
  return (getEnv().VIP_SENDERS ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
