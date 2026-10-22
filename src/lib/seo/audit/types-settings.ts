import { z } from "zod";

/**
 * Réglages d'audit d'un site : DTO exposé aux écrans (jamais d'identifiants en clair), valeurs par défaut,
 * bornes et validation d'une mise à jour. Miroir logique du modèle Prisma SiteAuditSettings.
 */

export const MAX_AUDIT_PAGES = 10_000;
export const MAX_SPEED_PAGES = 20; // pages PageSpeed choisies, hors accueil (≈ 42 mesures par site et par jour avec mobile + ordinateur)
export const MAX_REQUESTS_PER_SECOND = 5; // politesse : plafond appliqué quoi que demande l'utilisateur
export const MAX_RULES = 50; // règles d'inclusion, d'exclusion et paramètres d'URL à supprimer
export const MAX_URL_LIST = MAX_AUDIT_PAGES;

/** Fuseau des heures de lancement (UTC+0, sans heure d'été). */
export const AUDIT_TIMEZONE = "Africa/Abidjan";

export const AUDIT_FREQUENCIES = ["DAILY", "WEEKLY", "MANUAL"] as const;
export type AuditFrequencyValue = (typeof AUDIT_FREQUENCIES)[number];

export const AUDIT_FREQUENCY_LABELS: Record<AuditFrequencyValue, string> = {
  DAILY: "Quotidienne",
  WEEKLY: "Hebdomadaire",
  MANUAL: "À la demande seulement",
};

export const AUDIT_BOTS = ["MOBILE", "DESKTOP"] as const;
export type AuditBotValue = (typeof AUDIT_BOTS)[number];

export const AUDIT_BOT_LABELS: Record<AuditBotValue, string> = {
  MOBILE: "Robot mobile",
  DESKTOP: "Robot ordinateur",
};

/** Réglages tels que les voient les écrans. Les listes sont décodées ; les identifiants HTTP ne sortent jamais. */
export type AuditSettingsDto = {
  frequency: AuditFrequencyValue;
  hour: number; // 0-23, fuseau Africa/Abidjan
  minute: number; // 0-59
  weekday: number; // 1 = lundi … 7 = dimanche (utilisé si hebdomadaire)
  bot: AuditBotValue;
  requestsPerSecond: number;
  maxPages: number;
  renderJs: boolean;
  sourceSite: boolean;
  sourceSitemap: boolean;
  sourceUrlList: boolean;
  urlList: string[];
  includeRules: string[]; // motifs de chemin (« /blog/* ») ; la sémantique est celle du robot
  excludeRules: string[];
  stripParams: string[]; // paramètres d'URL à supprimer (« utm_source »)
  hasCredentials: boolean; // des identifiants HTTP sont enregistrés (jamais leur valeur)
  respectRobots: boolean;
  speedPages: string[]; // pages PageSpeed choisies, hors accueil ; vide = accueil + les 20 plus visitées (Search Console)
};

/**
 * Valeurs par défaut (conformes à la spec et aux décisions de l'utilisateur) : quotidienne à 2 h (Africa/Abidjan),
 * robot mobile, 2 requêtes/s, 5000 pages, rendu JavaScript désactivé, robots.txt respecté. Tout est modifiable par site.
 */
export const DEFAULT_AUDIT_SETTINGS: AuditSettingsDto = {
  frequency: "DAILY",
  hour: 2,
  minute: 0,
  weekday: 1,
  bot: "MOBILE",
  requestsPerSecond: 2,
  maxPages: 5000,
  renderJs: false,
  sourceSite: true,
  sourceSitemap: true,
  sourceUrlList: false,
  urlList: [],
  includeRules: [],
  excludeRules: [],
  stripParams: [],
  hasCredentials: false,
  respectRobots: true,
  speedPages: [],
};

/**
 * Décalage de lancement d'un site, en minutes (0 à windowMinutes - 1) APRÈS l'heure choisie, pour échelonner les sites
 * au lieu de tous les lancer à la même minute. Déterministe : hachage FNV-1a de l'identifiant du site.
 */
export function auditStartOffsetMinutes(siteId: string, windowMinutes = 60): number {
  const fenetre = Math.floor(windowMinutes);
  if (!Number.isFinite(fenetre) || fenetre <= 1) return 0;
  let h = 0x811c9dc5;
  for (let i = 0; i < siteId.length; i++) {
    h ^= siteId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % fenetre;
}

const rule = (nom: string) => z.string().trim().min(1, `${nom} : une valeur vide n'est pas permise.`).max(200, `${nom} : 200 caractères au plus par valeur.`);

const ruleList = (nom: string) =>
  z
    .array(rule(nom))
    .max(MAX_RULES, `${nom} : ${MAX_RULES} valeurs au plus.`)
    .transform((l) => [...new Set(l)]);

const httpUrl = z
  .string()
  .trim()
  .max(2000, "Une adresse est trop longue (2000 caractères au plus).")
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Une adresse n'est pas valide (http ou https attendu).");

/** Identifiants HTTP à enregistrer (chiffrés par la logique, jamais relus par les écrans). */
export const httpCredentialsSchema = z
  .object({
    utilisateur: z.string().min(1, "Renseignez l'utilisateur.").max(200, "L'utilisateur est trop long."),
    motDePasse: z.string().min(1, "Renseignez le mot de passe.").max(500, "Le mot de passe est trop long."),
  })
  .strict();
export type HttpCredentialsInput = z.infer<typeof httpCredentialsSchema>;

/**
 * Mise à jour partielle des réglages. `credentials` : un objet remplace les identifiants, null les supprime,
 * l'absence de la clé les laisse intacts.
 */
export const auditSettingsUpdateSchema = z
  .object({
    frequency: z.enum(AUDIT_FREQUENCIES, { error: "Choisissez une fréquence : quotidienne, hebdomadaire ou à la demande." }),
    hour: z.number({ error: "L'heure doit être un nombre." }).int("L'heure doit être un entier.").min(0, "L'heure est comprise entre 0 et 23.").max(23, "L'heure est comprise entre 0 et 23."),
    minute: z.number({ error: "La minute doit être un nombre." }).int("La minute doit être un entier.").min(0, "La minute est comprise entre 0 et 59.").max(59, "La minute est comprise entre 0 et 59."),
    weekday: z.number({ error: "Le jour doit être un nombre." }).int("Le jour doit être un entier.").min(1, "Le jour va de 1 (lundi) à 7 (dimanche).").max(7, "Le jour va de 1 (lundi) à 7 (dimanche)."),
    bot: z.enum(AUDIT_BOTS, { error: "Choisissez un robot : mobile ou ordinateur." }),
    requestsPerSecond: z
      .number({ error: "La vitesse doit être un nombre." })
      .int("La vitesse doit être un nombre entier de requêtes par seconde.")
      .min(1, "La vitesse est d'au moins 1 requête par seconde.")
      .max(MAX_REQUESTS_PER_SECOND, `La vitesse est plafonnée à ${MAX_REQUESTS_PER_SECOND} requêtes par seconde.`),
    maxPages: z
      .number({ error: "Le nombre de pages doit être un nombre." })
      .int("Le nombre de pages doit être un entier.")
      .min(1, "L'audit doit porter sur une page au moins.")
      .max(MAX_AUDIT_PAGES, `Un audit porte sur ${MAX_AUDIT_PAGES.toLocaleString("fr-FR")} pages au plus.`),
    renderJs: z.boolean({ error: "Le rendu JavaScript est à activer ou à désactiver." }),
    sourceSite: z.boolean(),
    sourceSitemap: z.boolean(),
    sourceUrlList: z.boolean(),
    urlList: z.array(httpUrl).max(MAX_URL_LIST, `La liste compte ${MAX_URL_LIST.toLocaleString("fr-FR")} adresses au plus.`).transform((l) => [...new Set(l)]),
    includeRules: ruleList("Règles d'inclusion"),
    excludeRules: ruleList("Règles d'exclusion"),
    stripParams: ruleList("Paramètres d'URL à supprimer"),
    respectRobots: z.boolean(),
    speedPages: z
      .array(httpUrl)
      .max(MAX_SPEED_PAGES, `Choisissez ${MAX_SPEED_PAGES} pages au plus pour la vitesse (l'accueil est toujours mesuré).`)
      .transform((l) => [...new Set(l)]),
    credentials: httpCredentialsSchema.nullable(),
  })
  .partial()
  .strict()
  .superRefine((v, ctx) => {
    if (v.sourceSite === false && v.sourceSitemap === false && v.sourceUrlList === false) {
      ctx.addIssue({ code: "custom", message: "Choisissez au moins une source d'exploration : le site, le sitemap ou une liste d'adresses.", path: ["sourceSite"] });
    }
    if (v.sourceUrlList === true && v.urlList !== undefined && v.urlList.length === 0) {
      ctx.addIssue({ code: "custom", message: "Indiquez au moins une adresse dans la liste, ou désactivez cette source.", path: ["urlList"] });
    }
  });

export type AuditSettingsUpdate = z.infer<typeof auditSettingsUpdateSchema>;
