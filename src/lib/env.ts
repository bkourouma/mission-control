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
  // Jeton Bearer DISTINCT, réservé à l'agent OpenClaw (/api/agent/*) : lister les projets, créer / déplacer des cartes. Aucun droit de suppression.
  AGENT_TOKEN: z.string().optional(),
  APP_URL: z.string().default("http://localhost:3000"),
  // Statistiques de visites : instance Umami (auto-hébergée) lue côté serveur ; l'identifiant ne quitte jamais le serveur.
  UMAMI_URL: z.string().optional(),
  UMAMI_USERNAME: z.string().optional(),
  UMAMI_PASSWORD: z.string().optional(),
  // Mots-clés et positions Google (Search Console) : clé JSON d'un compte de service, telle quelle ou encodée en base64 (une seule ligne).
  GSC_CREDENTIALS: z.string().optional(),
  // Positions Google des concurrents sur les mots-clés objectifs (Serper.dev) : vide = pas de relevé, la section explique quoi faire.
  SERPER_API_KEY: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // YouTube : clé d'API (facultative) pour lire les chaînes CONCURRENTES sans passer par le jeton d'une de tes chaînes.
  YOUTUBE_API_KEY: z.string().optional(),
  SYNC_INTERVAL_SECONDS: z.coerce.number().int().min(15).default(60),
  INITIAL_SYNC_DAYS: z.coerce.number().int().min(1).max(365).default(14),
  INITIAL_SYNC_MAX_MESSAGES: z.coerce.number().int().min(10).max(2000).default(200),
  VIP_SENDERS: z.string().optional(),
  // Alertes WhatsApp sortantes
  WHATSAPP_PROVIDER: z.enum(["evolution", "twilio", "webhook", "openclaw"]).optional(),
  WHATSAPP_URL: z.string().optional(),
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_INSTANCE: z.string().optional(),
  WHATSAPP_TO: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_WHATSAPP_FROM: z.string().optional(),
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
