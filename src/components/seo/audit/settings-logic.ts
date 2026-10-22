import {
  auditSettingsUpdateSchema,
  auditStartOffsetMinutes,
  MAX_AUDIT_PAGES,
  MAX_REQUESTS_PER_SECOND,
  MAX_SPEED_PAGES,
} from "@/lib/seo/audit/types-settings";
import type { AuditBotValue, AuditFrequencyValue, AuditSettingsDto, AuditSettingsUpdate } from "@/lib/seo/audit/types-settings";

/** Logique pure du formulaire des réglages d'audit (aucun accès réseau ni DOM). */

/** Minimum imposé par l'écran (le schéma accepte 1) : un audit sur moins de 100 pages n'a pas de sens. */
export const SCREEN_MIN_PAGES = 100;

export const REQUESTS_RANGE = { min: 1, max: MAX_REQUESTS_PER_SECOND } as const;
export const PAGES_RANGE = { min: SCREEN_MIN_PAGES, max: MAX_AUDIT_PAGES } as const;
export { MAX_SPEED_PAGES };

/** Action sur les identifiants HTTP enregistrés : les garder, les remplacer ou les effacer. */
export type CredentialsAction = "keep" | "replace" | "clear";

/** Valeurs saisies : listes en texte (une entrée par ligne), nombres en texte. */
export type AuditFormValues = {
  frequency: AuditFrequencyValue;
  hour: string;
  minute: string;
  weekday: string;
  bot: AuditBotValue;
  requestsPerSecond: string;
  maxPages: string;
  renderJs: boolean;
  sourceSite: boolean;
  sourceSitemap: boolean;
  sourceUrlList: boolean;
  urlList: string;
  includeRules: string;
  excludeRules: string;
  stripParams: string;
  respectRobots: boolean;
  speedPages: string;
  credUser: string;
  credPassword: string;
};

/** Champs auxquels une erreur peut être rattachée. */
export type AuditFieldKey =
  | "frequency"
  | "hour"
  | "minute"
  | "weekday"
  | "bot"
  | "requestsPerSecond"
  | "maxPages"
  | "renderJs"
  | "sources"
  | "urlList"
  | "includeRules"
  | "excludeRules"
  | "stripParams"
  | "respectRobots"
  | "speedPages"
  | "credUser"
  | "credPassword";

export type AuditFormErrors = Partial<Record<AuditFieldKey, string>>;

export const WEEKDAY_LABELS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: "lundi" },
  { value: 2, label: "mardi" },
  { value: 3, label: "mercredi" },
  { value: 4, label: "jeudi" },
  { value: 5, label: "vendredi" },
  { value: 6, label: "samedi" },
  { value: 7, label: "dimanche" },
];

/** Libellé d'un jour (1 = lundi … 7 = dimanche) ; chaîne vide hors bornes. */
export function weekdayLabel(day: number): string {
  return WEEKDAY_LABELS.find((j) => j.value === day)?.label ?? "";
}

/** Une entrée par ligne : espaces retirés, lignes vides ignorées, doublons supprimés (ordre conservé). */
export function parseLines(text: string): string[] {
  const vues = new Set<string>();
  for (const ligne of text.split(/\r?\n/)) {
    const v = ligne.trim();
    if (v) vues.add(v);
  }
  return [...vues];
}

/** Liste -> texte multi-lignes. */
export function joinLines(list: readonly string[]): string {
  return list.join("\n");
}

/** Nombre saisi en texte ; NaN si vide ou non numérique (jamais 0 par défaut). */
export function parseNumber(text: string): number {
  const t = text.trim().replace(/\s/g, "");
  if (t === "") return Number.NaN;
  return Number(t);
}

export function settingsToForm(dto: AuditSettingsDto): AuditFormValues {
  return {
    frequency: dto.frequency,
    hour: String(dto.hour),
    minute: String(dto.minute),
    weekday: String(dto.weekday),
    bot: dto.bot,
    requestsPerSecond: String(dto.requestsPerSecond),
    maxPages: String(dto.maxPages),
    renderJs: dto.renderJs,
    sourceSite: dto.sourceSite,
    sourceSitemap: dto.sourceSitemap,
    sourceUrlList: dto.sourceUrlList,
    urlList: joinLines(dto.urlList),
    includeRules: joinLines(dto.includeRules),
    excludeRules: joinLines(dto.excludeRules),
    stripParams: joinLines(dto.stripParams),
    respectRobots: dto.respectRobots,
    speedPages: joinLines(dto.speedPages),
    credUser: "",
    credPassword: "",
  };
}

/**
 * Action réelle sur les identifiants. Sans identifiants enregistrés, le choix n'existe pas :
 * saisir un utilisateur ou un mot de passe revient à les enregistrer.
 */
export function effectiveCredentialsAction(hasCredentials: boolean, mode: CredentialsAction, credUser: string, credPassword: string): CredentialsAction {
  if (hasCredentials) return mode;
  return credUser !== "" || credPassword !== "" ? "replace" : "keep";
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

/** Valeurs prêtes à envoyer (nombres, listes décodées), sans les identifiants. */
function toPayload(values: AuditFormValues) {
  return {
    frequency: values.frequency,
    hour: parseNumber(values.hour),
    minute: parseNumber(values.minute),
    weekday: parseNumber(values.weekday),
    bot: values.bot,
    requestsPerSecond: parseNumber(values.requestsPerSecond),
    maxPages: parseNumber(values.maxPages),
    renderJs: values.renderJs,
    sourceSite: values.sourceSite,
    sourceSitemap: values.sourceSitemap,
    sourceUrlList: values.sourceUrlList,
    urlList: parseLines(values.urlList),
    includeRules: parseLines(values.includeRules),
    excludeRules: parseLines(values.excludeRules),
    stripParams: parseLines(values.stripParams),
    respectRobots: values.respectRobots,
    speedPages: parseLines(values.speedPages),
  };
}

/** Mise à jour partielle : seuls les champs différents de la référence (`baseline`) sont renvoyés. */
export function buildUpdate(baseline: AuditSettingsDto, values: AuditFormValues, credentialsAction: CredentialsAction): AuditSettingsUpdate {
  const p = toPayload(values);
  const out: Record<string, unknown> = {};
  const set = (cle: keyof ReturnType<typeof toPayload>, different: boolean) => {
    if (different) out[cle] = p[cle];
  };
  set("frequency", p.frequency !== baseline.frequency);
  set("hour", !Object.is(p.hour, baseline.hour));
  set("minute", !Object.is(p.minute, baseline.minute));
  set("weekday", !Object.is(p.weekday, baseline.weekday));
  set("bot", p.bot !== baseline.bot);
  set("requestsPerSecond", !Object.is(p.requestsPerSecond, baseline.requestsPerSecond));
  set("maxPages", !Object.is(p.maxPages, baseline.maxPages));
  set("renderJs", p.renderJs !== baseline.renderJs);
  set("sourceSite", p.sourceSite !== baseline.sourceSite);
  set("sourceSitemap", p.sourceSitemap !== baseline.sourceSitemap);
  set("sourceUrlList", p.sourceUrlList !== baseline.sourceUrlList);
  set("urlList", !sameList(p.urlList, baseline.urlList));
  set("includeRules", !sameList(p.includeRules, baseline.includeRules));
  set("excludeRules", !sameList(p.excludeRules, baseline.excludeRules));
  set("stripParams", !sameList(p.stripParams, baseline.stripParams));
  set("respectRobots", p.respectRobots !== baseline.respectRobots);
  set("speedPages", !sameList(p.speedPages, baseline.speedPages));
  if (credentialsAction === "replace") out.credentials = { utilisateur: values.credUser, motDePasse: values.credPassword };
  else if (credentialsAction === "clear") out.credentials = null;
  return out as AuditSettingsUpdate;
}

/** Vrai s'il y a quelque chose à enregistrer. */
export function hasChanges(update: AuditSettingsUpdate): boolean {
  return Object.keys(update).length > 0;
}

function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** Premier numéro de ligne (à partir de 1, lignes vides comprises) dont l'adresse est invalide, ou null. */
function firstInvalidUrlLine(text: string): number | null {
  const lignes = text.split(/\r?\n/);
  for (let i = 0; i < lignes.length; i++) {
    const v = lignes[i].trim();
    if (v && !isHttpUrl(v)) return i + 1;
  }
  return null;
}

const FIELD_OF_PATH: Record<string, AuditFieldKey> = {
  frequency: "frequency",
  hour: "hour",
  minute: "minute",
  weekday: "weekday",
  bot: "bot",
  requestsPerSecond: "requestsPerSecond",
  maxPages: "maxPages",
  renderJs: "renderJs",
  sourceSite: "sources",
  sourceSitemap: "sources",
  sourceUrlList: "sources",
  urlList: "urlList",
  includeRules: "includeRules",
  excludeRules: "excludeRules",
  stripParams: "stripParams",
  respectRobots: "respectRobots",
  speedPages: "speedPages",
};

/**
 * Valide le formulaire entier : règles de l'écran d'abord (plus strictes ou plus précises), puis le schéma zod.
 * Un seul message par champ (le premier).
 */
export function validateForm(values: AuditFormValues, credentialsAction: CredentialsAction = "keep"): { ok: boolean; errors: AuditFormErrors } {
  const errors: AuditFormErrors = {};
  const poser = (cle: AuditFieldKey, message: string) => {
    if (!errors[cle]) errors[cle] = message;
  };

  // Règles propres à l'écran.
  const pages = parseNumber(values.maxPages);
  if (Number.isInteger(pages) && (pages < SCREEN_MIN_PAGES || pages > MAX_AUDIT_PAGES)) {
    poser("maxPages", `Le nombre de pages est compris entre ${SCREEN_MIN_PAGES} et ${MAX_AUDIT_PAGES.toLocaleString("fr-FR")}.`);
  }
  if (!values.sourceSite && !values.sourceSitemap && !values.sourceUrlList) {
    poser("sources", "Choisissez au moins une source d'exploration : le site, le sitemap ou une liste d'adresses.");
  }
  if (values.sourceUrlList && parseLines(values.urlList).length === 0) {
    poser("urlList", "Indiquez au moins une adresse dans la liste, ou désactivez cette source.");
  }
  const ligneUrl = firstInvalidUrlLine(values.urlList);
  if (ligneUrl !== null) poser("urlList", `Ligne ${ligneUrl} : l'adresse n'est pas valide (http ou https attendu).`);
  const ligneVitesse = firstInvalidUrlLine(values.speedPages);
  if (ligneVitesse !== null) poser("speedPages", `Ligne ${ligneVitesse} : l'adresse n'est pas valide (http ou https attendu).`);

  // Schéma partagé avec le serveur.
  const candidat: Record<string, unknown> = { ...toPayload(values) };
  if (credentialsAction === "replace") candidat.credentials = { utilisateur: values.credUser, motDePasse: values.credPassword };
  const res = auditSettingsUpdateSchema.safeParse(candidat);
  if (!res.success) {
    for (const issue of res.error.issues) {
      const [tete, sous] = issue.path;
      if (tete === "credentials") {
        poser(sous === "motDePasse" ? "credPassword" : "credUser", issue.message);
        continue;
      }
      const cle = typeof tete === "string" ? FIELD_OF_PATH[tete] : undefined;
      if (cle) poser(cle, issue.message);
    }
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

/** Heure de lancement affichée, toujours dans le fuseau du serveur. */
export function startTimeLabel(hour: number, minute: number): string {
  const deux = (n: number) => String(Math.trunc(n)).padStart(2, "0");
  return `${deux(hour)}:${deux(minute)} (heure d'Abidjan, UTC)`;
}

/** Explication de l'échelonnement ; avec l'identifiant du site, précise son décalage propre. */
export function staggerExplanation(siteId?: string): string {
  const base = "Pour ne pas lancer tous les sites en même temps, l'audit démarre entre l'heure choisie et 59 minutes plus tard";
  if (!siteId) return `${base}.`;
  const n = auditStartOffsetMinutes(siteId);
  return `${base} (${n} ${n > 1 ? "minutes" : "minute"} pour ce site).`;
}

/** Remplace toute occurrence des secrets par des points : un message d'erreur n'en laisse jamais passer. */
export function redactSecrets(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const s of secrets) {
    if (s.length >= 3) out = out.split(s).join("•••");
  }
  return out;
}

/** Rappel affiché près des champs d'adresses (la route refuse celles d'un autre domaine). */
export const DOMAIN_REMINDER = "Les adresses doivent appartenir au domaine du site.";

/**
 * Rattache un message d'erreur du serveur à un champ quand on peut le deviner (liste d'adresses, pages de vitesse, sources) ;
 * sinon `field` vaut null et le message est général. Les secrets saisis sont masqués dans tous les cas.
 */
export function routeServerError(message: string, secrets: readonly string[]): { field: AuditFieldKey | null; message: string } {
  const texte = redactSecrets(message, secrets);
  let field: AuditFieldKey | null = null;
  if (/source d'exploration/i.test(texte)) field = "sources";
  else if (/pages de vitesse/i.test(texte)) field = "speedPages";
  else if (/liste d'adresses|au moins une adresse/i.test(texte)) field = "urlList";
  return { field, message: texte };
}
