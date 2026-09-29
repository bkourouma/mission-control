import { z } from "zod";

/** Schémas de validation partagés entre les routes API et les formulaires (zod fonctionne aussi côté navigateur). */

const port = z.coerce.number().int().min(1).max(65535);
const host = z
  .string()
  .trim()
  .min(3)
  .max(253)
  .regex(/^[a-z0-9.-]+$/i, "Nom d'hôte invalide (ex. imap.exemple.com)");

export const serverSchema = z.object({ host, port, secure: z.boolean() });

export const imapAccountSchema = z.object({
  label: z.string().trim().min(1, "Donne un nom au compte").max(60),
  email: z.email("Adresse email invalide").transform((s) => s.toLowerCase()),
  /** Par défaut, l'adresse email complète. */
  username: z.string().trim().min(1).max(200).optional(),
  password: z.string().min(1, "Mot de passe requis").max(500),
  imap: serverSchema,
  smtp: serverSchema
    .extend({
      username: z.string().trim().min(1).max(200).optional(),
      password: z.string().min(1).max(500).optional(),
    })
    .optional(),
});
export type ImapAccountInput = z.infer<typeof imapAccountSchema>;

export const accountPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    enabled: z.boolean(),
  })
  .partial();

export const emailPatchSchema = z
  .object({
    isRead: z.boolean(),
    workflow: z.enum(["NONE", "NEEDS_ACTION", "WAITING"]),
    archived: z.boolean(),
  })
  .partial();

export const emailQuerySchema = z.object({
  accountId: z.string().optional(),
  priority: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(",").filter(Boolean) : []))
    .pipe(z.array(z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]))),
  status: z.enum(["all", "unread", "read", "needs_action", "waiting"]).default("all"),
  q: z.string().trim().max(200).optional(),
  important: z.enum(["1", "0"]).optional(),
  sort: z.enum(["recent", "urgency"]).default("recent"),
  limit: z.coerce.number().int().min(1).max(100).default(40),
  cursor: z.string().optional(),
});

// ── Webhooks entrants (OpenClaw / WhatsApp) ──

export const openclawIngestSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("task"),
    /** Identifiant côté OpenClaw : renvoyer le même id met à jour la tâche (queued → running → success). */
    externalId: z.string().min(1).max(200).optional(),
    name: z.string().min(1).max(200),
    kind: z.string().max(40).optional(),
    status: z.enum(["QUEUED", "RUNNING", "SUCCESS", "ERROR"]),
    message: z.string().max(2000).optional(),
    logTail: z.string().max(8000).optional(),
    exitCode: z.number().int().optional(),
    durationMs: z.number().int().min(0).optional(),
    startedAt: z.coerce.date().optional(),
    finishedAt: z.coerce.date().optional(),
  }),
  z.object({
    type: z.literal("heartbeat"),
    source: z.string().max(60).optional(),
    status: z.enum(["ONLINE", "BUSY", "ERROR"]).default("ONLINE"),
    cpuPercent: z.number().min(0).max(100).optional(),
    memPercent: z.number().min(0).max(100).optional(),
    diskPercent: z.number().min(0).max(100).optional(),
    message: z.string().max(500).optional(),
  }),
]);

export const whatsappIngestSchema = z.object({
  externalId: z.string().min(1).max(200).optional(),
  direction: z.enum(["INBOUND", "OUTBOUND"]).default("INBOUND"),
  contact: z.string().min(1).max(120),
  body: z.string().min(1).max(4000),
  isAlert: z.boolean().default(false),
  receivedAt: z.coerce.date().optional(),
});
