import { z } from "zod";
import { commitTitle, normalizeRepoName } from "@/lib/repos";

/** Schémas de validation partagés entre les routes API et les formulaires (zod fonctionne aussi côté navigateur). */

// Messages en français : ils s'affichent tels quels dans le formulaire d'ajout de compte (sinon zod répond en anglais).
const PORT_INVALIDE = "Port invalide : un nombre entre 1 et 65535.";
const port = z.coerce.number({ error: PORT_INVALIDE }).int(PORT_INVALIDE).min(1, PORT_INVALIDE).max(65535, PORT_INVALIDE);
const host = z
  .string()
  .trim()
  .min(3, "Indique le serveur (ex. imap.exemple.com).")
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
      saveToSent: z.boolean().optional(),
    })
    .optional(),
});
export type ImapAccountInput = z.infer<typeof imapAccountSchema>;

export const accountPatchSchema = z
  .object({
    label: z.string().trim().min(1).max(60),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    enabled: z.boolean(),
    /** Nom affiché dans « De : » — null pour l'effacer. */
    senderName: z.string().trim().max(80).nullable(),
    /** Signature ajoutée aux réponses — null ou vide pour la retirer. */
    signature: z.string().max(2000).nullable(),
    /** Serveur d'envoi (comptes IMAP). Le mot de passe est facultatif : absent = on garde l'actuel. null = retirer l'envoi. */
    smtp: serverSchema
      .extend({
        username: z.string().trim().min(1).max(200).optional(),
        password: z.string().min(1).max(500).optional(),
        saveToSent: z.boolean().optional(),
      })
      .nullable(),
  })
  .partial();
export type AccountPatch = z.infer<typeof accountPatchSchema>;

export const replySchema = z.object({
  to: z.array(z.email("Adresse de destinataire invalide")).min(1, "Indique au moins un destinataire").max(20),
  cc: z.array(z.email("Adresse en copie invalide")).max(20).default([]),
  subject: z.string().trim().min(1, "L'objet est vide").max(300),
  text: z.string().trim().min(1, "Le message est vide").max(50_000),
  includeQuote: z.boolean().default(true),
  markWaiting: z.boolean().default(false),
});
export type ReplyInput = z.infer<typeof replySchema>;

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

// ── Kanban ──

const color = z.string().regex(/^#[0-9a-f]{6}$/i, "Couleur invalide");
const cardStatus = z.enum(["TODO", "DOING", "BLOCKED", "DONE"]);
const priority = z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]);
/**
 * Une date (« 2026-10-15 » d'un champ date, ou ISO) ; null = pas d'échéance.
 * `.nullable()` teste null AVANT la coercition : `z.coerce.date()` transformerait null en new Date(null), soit le
 * 1er janvier 1970 (une tâche créée sans échéance s'affichait « 1 janv. · en retard »).
 */
const dueDate = z.coerce.date().nullable();

/** Un dépôt GitHub saisi librement (« proprietaire/depot » ou adresse GitHub) → « proprietaire/depot ». */
const repoName = z
  .string()
  .refine((s) => normalizeRepoName(s) !== null, { error: (iss) => `Dépôt invalide : « ${String(iss.input)} » (attendu : proprietaire/depot ou adresse GitHub).` })
  .transform((s) => normalizeRepoName(s) as string);

export const projectCreateSchema = z.object({
  name: z.string().trim().min(1, "Donne un nom au projet").max(80),
  description: z.string().trim().max(500).optional(),
  color: color.optional(),
  /** Dépôts GitHub suivis pour ce projet. */
  repos: z.array(repoName).max(20, "20 dépôts au maximum par projet").optional(),
});
export type ProjectCreate = z.infer<typeof projectCreateSchema>;

export const projectPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    description: z.string().max(500).nullable(),
    color,
    status: z.enum(["ACTIVE", "PAUSED", "DONE"]),
    /** Remplace la liste des dépôts du projet (absent = inchangée). */
    repos: z.array(repoName).max(20, "20 dépôts au maximum par projet"),
  })
  .partial();
export type ProjectPatch = z.infer<typeof projectPatchSchema>;

/**
 * Rapport d'OpenClaw sur l'état de dépôts GitHub (POST /api/ingest/repos).
 * Champ absent = valeur inchangée ; `null` = inconnu (efface la valeur précédente).
 */
const count = z.number().int().min(0).max(1_000_000);
export const repoIngestSchema = z.object({
  repos: z
    .array(
      z.object({
        fullName: repoName,
        defaultBranch: z.string().max(200).nullish(),
        lastCommit: z
          .object({
            sha: z.string().min(1).max(64),
            /** Seule la première ligne est conservée. */
            message: z.string().max(20_000).transform((m) => commitTitle(m)),
            author: z.string().max(200).nullish(),
            date: z.coerce.date({ error: "Date du commit invalide (format ISO 8601 attendu, ex. 2026-10-01T09:30:00Z)" }),
          })
          .nullish(),
        commits7d: count.nullish(),
        openPrs: count.nullish(),
        ci: z
          .object({
            status: z.enum(["SUCCESS", "FAILURE", "PENDING", "NONE"]),
            /** Affiché comme lien : http(s) uniquement. */
            url: z.string().max(500).regex(/^https?:\/\//i, "Adresse http(s) attendue").nullish(),
          })
          .nullish(),
        /**
         * Sessions claude.ai/code repérées sur GitHub (branches `claude/*`, PR portant un lien de session).
         * La liste est celle de l'instant : absente = on ne touche à rien.
         */
        claudeSessions: z
          .array(
            z.object({
              branch: z.string().min(1).max(200),
              title: z.string().trim().max(300),
              prNumber: z.number().int().min(1).nullish(),
              prState: z.enum(["OPEN", "MERGED", "CLOSED"]).nullish(),
              prUrl: z.string().max(500).regex(/^https?:\/\//i, "Adresse http(s) attendue").nullish(),
              sessionUrl: z.string().max(500).regex(/^https:\/\/claude\.ai\//i, "Adresse claude.ai attendue").nullish(),
              updatedAt: z.coerce.date({ error: "Date d'activité invalide (format ISO 8601 attendu)" }),
            }),
          )
          .max(60)
          .optional(),
      }),
    )
    .min(1, "Aucun dépôt dans le rapport")
    .max(100, "100 dépôts au maximum par rapport"),
});
export type RepoIngest = z.infer<typeof repoIngestSchema>;

export const cardCreateSchema = z.object({
  title: z.string().trim().min(1, "Donne un titre à la tâche").max(200),
  description: z.string().max(4000).nullish(),
  status: cardStatus.optional(),
  priority: priority.optional(),
  blocker: z.string().max(500).nullish(),
  dueDate: dueDate.optional(),
  emailId: z.string().optional(),
});
export type CardCreate = z.infer<typeof cardCreateSchema>;

export const cardPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().max(4000).nullable(),
    status: cardStatus,
    priority,
    blocker: z.string().max(500).nullable(),
    dueDate,
  })
  .partial();
export type CardPatch = z.infer<typeof cardPatchSchema>;

export const cardMoveSchema = z.object({ status: cardStatus, index: z.number().int().min(0).max(10_000) });

// ── Alertes WhatsApp ──

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Heure invalide (HH:MM)");

export const alertSettingsPatchSchema = z
  .object({
    enabled: z.boolean(),
    recipient: z.string().max(40).nullable(),
    alertEmail: z.boolean(),
    emailMinPriority: z.enum(["HIGH", "URGENT"]),
    alertBlocked: z.boolean(),
    alertOverdue: z.boolean(),
    alertTaskError: z.boolean(),
    alertVpsOffline: z.boolean(),
    alertCiFailed: z.boolean(),
    alertStale: z.boolean(),
    alertDueSoon: z.boolean(),
    morningDigest: z.boolean(),
    alertYoutube: z.boolean(),
    alertSeo: z.boolean(),
    youtubeWeekly: z.boolean(),
    alertAutopilot: z.boolean(),
    autopilotWeekly: z.boolean(),
    digestTime: hhmm,
    quietEnabled: z.boolean(),
    quietStart: hhmm,
    quietEnd: hhmm,
  })
  .partial();
export type AlertSettingsPatch = z.infer<typeof alertSettingsPatchSchema>;

/**
 * Accusé de la file d'envoi OpenClaw (POST /api/ingest/outbox) : `ok:true` = envoyé ;
 * `ok:false` = échec (le message reste en attente, la tentative est comptée).
 */
export const outboxAckSchema = z.discriminatedUnion("ok", [
  z.object({ id: z.string().min(1).max(100), ok: z.literal(true) }),
  z.object({
    id: z.string().min(1).max(100),
    ok: z.literal(false),
    error: z
      .string()
      .trim()
      .transform((s) => s.slice(0, 500) || "Échec non précisé.")
      .default("Échec non précisé."),
  }),
]);
export type OutboxAck = z.infer<typeof outboxAckSchema>;

// ── Claude sur les dépôts (runs) ──

/** Création d'un run depuis le dashboard : une issue existante (numéro) OU une nouvelle issue (titre) — le relais la crée avec `gh`. */
export const runCreateSchema = z
  .object({
    repo: repoName,
    issueNumber: z.coerce.number().int().min(1).max(10_000_000).optional(),
    title: z.string().trim().max(200).optional(),
    body: z.string().trim().max(10_000).optional(),
  })
  .refine((v) => v.issueNumber !== undefined || !!v.title, { error: "Indique le numéro d'une issue existante, ou le titre d'une nouvelle issue.", path: ["title"] });
export type RunCreate = z.infer<typeof runCreateSchema>;

const httpUrl = z.string().max(500).regex(/^https?:\/\//i, "Adresse http(s) attendue");

/** Rapport du relais sur un run (POST /api/ingest/runs/:id) : événements bruts du flux + statut et informations de suivi. */
export const runReportSchema = z.object({
  events: z.array(z.unknown()).max(200, "200 événements au maximum par envoi").default([]),
  status: z.enum(["RUNNING", "SUCCESS", "FAILED", "STOPPED"]).optional(),
  /** Titre réel de l'issue (la demande n'avait que « Issue n°12 »). */
  title: z.string().trim().min(1).max(200).optional(),
  issueNumber: z.number().int().min(1).nullish(),
  issueUrl: httpUrl.nullish(),
  branch: z.string().max(200).nullish(),
  prUrl: httpUrl.nullish(),
  error: z.string().max(2000).nullish(),
  /** Analyse SEO : contenu de rapport.json (validé par seoReportSchema à l'enregistrement). */
  report: z.unknown().optional(),
});
export type RunReport = z.infer<typeof runReportSchema>;

// ── Sessions Claude du PC (POST /api/ingest/sessions) ──

/** Un événement DÉJÀ réduit par l'agent du PC : jamais le contenu brut d'un fichier lu. */
const sessionEventSchema = z.object({
  kind: z.enum(["init", "prompt", "text", "tool_use", "tool_result"]),
  tool: z.string().max(80).nullish(),
  toolUseId: z.string().max(200).nullish(),
  title: z.string().max(400),
  detail: z.string().max(8000).nullish(),
  isError: z.boolean().default(false),
  at: z.coerce.date().optional(),
});
export type SessionEventIn = z.infer<typeof sessionEventSchema>;

const sessionIdSchema = z.string().min(8).max(100).regex(/^[A-Za-z0-9_-]+$/, "Identifiant de session invalide");

export const sessionReportSchema = z.object({
  host: z.string().trim().max(100).nullish(),
  sessions: z
    .array(
      z.object({
        sessionId: sessionIdSchema,
        cwd: z.string().max(500).nullish(),
        /** Dépôt déduit du `git remote` du dossier ; absent → rapproché par le nom du dossier. */
        repo: z.string().max(200).nullish(),
        title: z.string().trim().max(200).nullish(),
        branch: z.string().max(200).nullish(),
        entrypoint: z.string().max(60).nullish(),
        model: z.string().max(100).nullish(),
        live: z.boolean(),
        startedAt: z.coerce.date().nullish(),
        lastActivityAt: z.coerce.date().nullish(),
        /** Octet du transcript d'où partent les `events` ; si le serveur en est ailleurs, l'envoi est ignoré (pas de doublon). */
        fromCursor: z.number().int().min(0).max(2_000_000_000).optional(),
        /** Octet du transcript atteint après les `events`. */
        cursor: z.number().int().min(0).max(2_000_000_000).optional(),
        /** Le transcript a été réécrit : on repart de zéro. */
        reset: z.boolean().optional(),
        events: z.array(sessionEventSchema).max(200, "200 événements au maximum par session et par envoi").default([]),
      }),
    )
    .min(1, "Aucune session dans le rapport")
    .max(40, "40 sessions au maximum par rapport"),
});
export type SessionReport = z.infer<typeof sessionReportSchema>;
