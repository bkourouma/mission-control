/**
 * Logique pure des formulaires de site (sans DOM, testée) : valeurs initiales, conversions, corps PATCH,
 * pays et langues, suggestion de propriété Search Console, phrase de résumé de l'import Umami.
 */
import { matchProperty, normalizeHost } from "@/lib/search";
import { EMPTY_SITE_FORM, MAX_COMPETITORS } from "@/lib/seo/sites-types";
import type { GscPropertyOption, SiteDto, SiteFormValues, UmamiImportResult, UmamiWebsiteOption } from "@/lib/seo/sites-types";
import type { SiteScope } from "@/lib/seo/types";

export interface CodeOption {
  value: string;
  label: string;
}

/** Pays utiles (libellés français), l'Afrique francophone d'abord. */
export const COUNTRY_OPTIONS: CodeOption[] = [
  { value: "ci", label: "Côte d'Ivoire" },
  { value: "sn", label: "Sénégal" },
  { value: "ml", label: "Mali" },
  { value: "bf", label: "Burkina Faso" },
  { value: "cm", label: "Cameroun" },
  { value: "ga", label: "Gabon" },
  { value: "tg", label: "Togo" },
  { value: "bj", label: "Bénin" },
  { value: "gn", label: "Guinée" },
  { value: "ne", label: "Niger" },
  { value: "cd", label: "RD Congo" },
  { value: "fr", label: "France" },
  { value: "be", label: "Belgique" },
  { value: "ca", label: "Canada" },
  { value: "ma", label: "Maroc" },
  { value: "dz", label: "Algérie" },
  { value: "tn", label: "Tunisie" },
];

export const LANGUAGE_OPTIONS: CodeOption[] = [
  { value: "fr", label: "Français" },
  { value: "en", label: "Anglais" },
  { value: "pt", label: "Portugais" },
  { value: "ar", label: "Arabe" },
  { value: "es", label: "Espagnol" },
];

/** Valeur spéciale de la liste déroulante : l'utilisateur saisit lui-même un code ISO. */
export const OTHER_CODE = "__autre__";

/** Code à 2 lettres, en minuscules ; chaîne vide si le texte n'en contient pas deux. */
export function normalizeCode(value: string): string {
  const v = value.trim().toLowerCase();
  return /^[a-z]{2}$/.test(v) ? v : "";
}

export const isListedCode = (options: CodeOption[], code: string): boolean => options.some((o) => o.value === code);

export function codeLabel(options: CodeOption[], code: string): string {
  return options.find((o) => o.value === code)?.label ?? code.toUpperCase();
}

/** Les portées « sous-dossier » et « URL » demandent une valeur ; les autres la déduisent du domaine. */
export const scopeNeedsValue = (scope: SiteScope): boolean => scope === "SUBFOLDER" || scope === "URL";

export function scopeValueHelp(scope: SiteScope): { label: string; placeholder: string } {
  return scope === "URL"
    ? { label: "Adresse de la page", placeholder: "https://exemple.com/offre" }
    : { label: "Sous-dossier", placeholder: "/blog" };
}

/** Un site tel que le serveur le renvoie → valeurs du formulaire (tout en texte, « » = non renseigné). */
export function siteToFormValues(site: SiteDto): SiteFormValues {
  return {
    name: site.name,
    domain: site.domain,
    scope: site.scope,
    scopeValue: site.scopeValue ?? "",
    country: site.country || EMPTY_SITE_FORM.country,
    language: site.language || EMPTY_SITE_FORM.language,
    city: site.city ?? "",
    gscProperty: site.gscProperty ?? "",
    ga4PropertyId: site.ga4PropertyId ?? "",
    umamiWebsiteId: site.umamiWebsiteId ?? "",
    folderId: site.folderId ?? "",
  };
}

/** Champs du bloc « Général » ; les sources de données et le dossier ont leurs propres sections. */
export const GENERAL_KEYS = ["name", "domain", "scope", "scopeValue", "country", "language", "city"] as const;
export const SOURCE_KEYS = ["gscProperty", "ga4PropertyId", "umamiWebsiteId"] as const;
export type SiteFormKey = keyof SiteFormValues;

const clean = (key: SiteFormKey, value: string): string => (key === "scope" ? value : value.trim());

/**
 * Corps d'un PATCH : seulement les champs de `keys` dont la valeur a changé (comparaison après suppression des
 * espaces de bord). Un champ facultatif vidé part en chaîne vide (le serveur la lit comme « non renseigné »).
 */
export function buildPatchBody(
  initial: SiteFormValues,
  current: SiteFormValues,
  keys: readonly SiteFormKey[] = Object.keys(EMPTY_SITE_FORM) as SiteFormKey[],
): Partial<SiteFormValues> {
  const body: Record<string, string> = {};
  for (const key of keys) {
    const next = clean(key, current[key]);
    if (next !== clean(key, initial[key])) body[key] = next;
  }
  return body as Partial<SiteFormValues>;
}

/** Corps de création : valeurs nettoyées, champs facultatifs vides gardés en chaîne vide. */
export function buildCreateBody(values: SiteFormValues): SiteFormValues {
  const out: SiteFormValues = { ...values };
  for (const key of Object.keys(out) as SiteFormKey[]) {
    (out as unknown as Record<string, string>)[key] = clean(key, out[key]);
  }
  if (!scopeNeedsValue(out.scope)) out.scopeValue = "";
  return out;
}

export interface FieldProblem {
  field: SiteFormKey;
  message: string;
}

/** Contrôles de confort avant l'envoi (le serveur reste seul juge). */
export function checkSiteForm(values: SiteFormValues, mode: "create" | "edit" = "create"): FieldProblem | null {
  if (mode === "edit" && !values.name.trim()) return { field: "name", message: "Le nom ne peut pas être vide." };
  if (!values.domain.trim()) return { field: "domain", message: "Saisissez le domaine ou l'adresse du site." };
  if (scopeNeedsValue(values.scope) && !values.scopeValue.trim()) {
    return {
      field: "scopeValue",
      message: values.scope === "URL" ? "Saisissez l'adresse complète de la page suivie." : "Saisissez le sous-dossier suivi, par exemple /blog.",
    };
  }
  if (!normalizeCode(values.country)) return { field: "country", message: "Le pays est un code de deux lettres, par exemple ci." };
  if (!normalizeCode(values.language)) return { field: "language", message: "La langue est un code de deux lettres, par exemple fr." };
  return null;
}

/** Propriété Search Console suggérée pour ce domaine (ou null), parmi celles que le compte de service voit. */
export function suggestGscProperty(properties: GscPropertyOption[], domain: string): string | null {
  return matchProperty(
    properties.map((p) => ({ siteUrl: p.siteUrl, permissionLevel: p.permissionLevel ?? undefined })),
    domain,
  );
}

/** Site Umami dont le domaine correspond (et qui n'est lié à aucun autre site), pour proposer le rapprochement. */
export function suggestUmamiWebsite(websites: UmamiWebsiteOption[], domain: string, currentSiteId?: string): UmamiWebsiteOption | null {
  const host = normalizeHost(domain);
  if (!host) return null;
  return websites.find((w) => normalizeHost(w.domain) === host && !isUmamiTakenByOther(w, currentSiteId)) ?? null;
}

/** Une option Umami est-elle déjà prise par un AUTRE site ? */
export const isUmamiTakenByOther = (w: UmamiWebsiteOption, currentSiteId?: string): boolean =>
  w.linkedSiteId !== null && w.linkedSiteId !== currentSiteId;

/** Une source est-elle renseignée ? */
export const sourceIsSet = (value: string | null | undefined): boolean => Boolean(value && value.trim());

const plural = (n: number, one: string, many: string): string => `${n} ${n > 1 ? many : one}`;

export interface ImportSummary {
  message: string;
  tone: "success" | "info" | "warning";
}

/** Phrase annoncée après l'import des sites Umami. */
export function summarizeImport(result: UmamiImportResult): ImportSummary {
  if (!result.configured) return { message: "Umami n'est pas configuré.", tone: "warning" };
  const created = result.created.length;
  const linked = result.linked.length;
  const skipped = result.skipped.length;
  if (created === 0 && linked === 0 && result.existing === 0 && skipped === 0) {
    return { message: "Aucun site trouvé dans Umami.", tone: "info" };
  }
  if (created === 0 && linked === 0 && skipped === 0) {
    return { message: "Tous vos sites Umami sont déjà importés.", tone: "info" };
  }
  const parts: string[] = [];
  if (created > 0) parts.push(plural(created, "site importé", "sites importés"));
  if (linked > 0) parts.push(`${plural(linked, "site existant rattaché", "sites existants rattachés")} à Umami`);
  if (result.existing > 0) parts.push(`${result.existing} déjà ${result.existing > 1 ? "présents" : "présent"}`);
  if (skipped > 0) parts.push(`${plural(skipped, "ignoré", "ignorés")} (domaine absent ou inutilisable)`);
  const sentence = `${parts.join(", ")}.`;
  return {
    message: sentence.charAt(0).toUpperCase() + sentence.slice(1),
    tone: created + linked === 0 ? "warning" : "success",
  };
}

/** Compteur de concurrents : « 3 / 10 ». */
export const competitorCounter = (count: number): string => `${count} / ${MAX_COMPETITORS}`;
export const canAddCompetitor = (count: number): boolean => count < MAX_COMPETITORS;

/** La suppression n'est activée que si le domaine retapé est celui du site (casse, espaces, « www. » ignorés). */
export function isDeleteConfirmed(typed: string, domain: string): boolean {
  const a = normalizeHost(typed);
  return a !== "" && a === normalizeHost(domain);
}

/** Devine le champ visé par un message d'erreur du serveur, quand c'est évident (sinon null). */
export function guessErrorField(message: string): SiteFormKey | null {
  const m = message.toLowerCase();
  if (m.includes("search console")) return "gscProperty";
  if (m.includes("ga4")) return "ga4PropertyId";
  if (m.includes("umami")) return "umamiWebsiteId";
  if (m.includes("domaine") || m.includes("adresse du site")) return "domain";
  if (m.includes("pays")) return "country";
  if (m.includes("langue")) return "language";
  if (m.includes("sous-dossier") || m.includes("url")) return "scopeValue";
  if (m.includes("nom")) return "name";
  return null;
}

/** Code renvoyé par le serveur (409) quand le domaine est déjà suivi par un autre site. */
export const DUPLICATE_DOMAIN_ERROR_CODE = "duplicate_domain";

/** Nom du site déjà présent si l'erreur est un « domaine déjà suivi » (409 de code dédié), sinon null. */
export function duplicateDomainSiteName(err: unknown): string | null {
  const e = err as { status?: number; errorCode?: string; body?: { existingSite?: { name?: unknown } } } | null;
  if (!e || e.status !== 409 || e.errorCode !== DUPLICATE_DOMAIN_ERROR_CODE) return null;
  const name = e.body?.existingSite?.name;
  return typeof name === "string" && name.trim() ? name : "un autre site";
}

/** Question posée avant de créer un site dont le domaine est déjà suivi. */
export const duplicateDomainQuestion = (siteName: string): string => `Ce domaine est déjà suivi par le site « ${siteName} ». Créer quand même ?`;

/** Corps de création renvoyé après confirmation de l'utilisateur. */
export const withDuplicateConfirmation = (body: SiteFormValues): SiteFormValues & { confirmDuplicateDomain: true } => ({ ...body, confirmDuplicateDomain: true });
