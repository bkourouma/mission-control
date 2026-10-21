import { z } from "zod";
import { HttpError } from "@/lib/http";
import { DEFAULT_COUNTRY, DEFAULT_LANGUAGE } from "@/lib/seo/sites-types";
import type { SiteScope } from "@/lib/seo/types";

/**
 * Validation et normalisation des formulaires « Sites » (F1). PUR : utilisable côté navigateur comme côté serveur.
 * Pour tous les champs facultatifs, « » (après rognage) et null signifient « non renseigné ».
 */

// ─────────────────────────────────────────────────────────────
// Domaines
// ─────────────────────────────────────────────────────────────

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TLD = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
const HAS_PROTOCOL = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * « https://www.Exemple.com:8080/blog?x=1 » → « exemple.com ».
 * Renvoie null si ce n'est pas un nom d'hôte valide (au moins un point, pas d'adresse IP, étiquettes correctes).
 */
export function normalizeDomain(input: string): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value)) return null;
  let host: string;
  try {
    host = new URL(HAS_PROTOCOL.test(value) ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/\.+$/, "").replace(/^www\./, "");
  if (!host || host.length > 253) return null;
  const labels = host.split(".");
  if (labels.length < 2) return null;
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (!TLD.test(labels[labels.length - 1])) return null;
  return host;
}

export interface ResolvedScope {
  domain: string;
  scope: SiteScope;
  scopeValue: string;
}

export interface ScopeInput {
  domain: string;
  scope: SiteScope;
  scopeValue?: string | null;
}

type Resolution = { ok: true; value: ResolvedScope } | { ok: false; message: string; path: "domain" | "scopeValue" };

const fail = (path: "domain" | "scopeValue", message: string): Resolution => ({ ok: false, message, path });

/** Chemin normalisé (« /blog »), ou null s'il est vide. */
function normalizePath(raw: string): string | null {
  const path = raw.replace(/[?#].*$/, "").replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  if (!path) return null;
  return path.startsWith("/") ? path : `/${path}`;
}

/** Version sans exception de resolveSiteScope : les schémas zod s'en servent pour rattacher l'erreur au bon champ. */
function tryResolveSiteScope(values: ScopeInput): Resolution {
  const scopeText = (values.scopeValue ?? "").trim();

  if (values.scope === "SUBDOMAIN") {
    const host = normalizeDomain(scopeText || values.domain);
    if (!host) {
      return scopeText
        ? fail("scopeValue", "Le sous-domaine est invalide (ex. blog.exemple.com).")
        : fail("domain", "Le domaine est invalide (ex. exemple.com).");
    }
    return { ok: true, value: { domain: host, scope: "SUBDOMAIN", scopeValue: host } };
  }

  if (values.scope === "URL") {
    const raw = scopeText || values.domain.trim();
    const invalid = fail("scopeValue", "L'adresse (URL) est invalide (ex. https://exemple.com/offre).");
    let url: URL;
    try {
      url = new URL(HAS_PROTOCOL.test(raw) ? raw : `https://${raw}`);
    } catch {
      return invalid;
    }
    const host = normalizeDomain(url.hostname);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !host) return invalid;
    url.hash = "";
    return { ok: true, value: { domain: host, scope: "URL", scopeValue: url.toString() } };
  }

  const domain = normalizeDomain(values.domain);
  if (!domain) return fail("domain", "Le domaine est invalide (ex. exemple.com).");

  if (values.scope === "SUBFOLDER") {
    let rest = scopeText.replace(HAS_PROTOCOL, "");
    if (!rest.startsWith("/")) {
      // « exemple.com/blog » : le début est l'hôte si c'en est un ; sinon (« blog/2024 ») tout est le chemin.
      const slash = rest.indexOf("/");
      const head = slash === -1 ? rest : rest.slice(0, slash);
      const headHost = head.includes(".") ? normalizeDomain(head) : null;
      if (headHost) {
        if (headHost !== domain) return fail("scopeValue", "Le sous-dossier doit appartenir au domaine du site.");
        rest = slash === -1 ? "" : rest.slice(slash);
      }
    }
    const path = normalizePath(rest);
    if (!path) return fail("scopeValue", "Indiquez le sous-dossier suivi, par ex. /blog.");
    return { ok: true, value: { domain, scope: "SUBFOLDER", scopeValue: `${domain}${path}` } };
  }

  return { ok: true, value: { domain, scope: "DOMAIN", scopeValue: domain } };
}

/** Calcule domaine et valeur de portée normalisés ; lève HttpError(400) avec un message français si c'est invalide. */
export function resolveSiteScope(values: ScopeInput): ResolvedScope {
  const res = tryResolveSiteScope(values);
  if (!res.ok) throw new HttpError(400, res.message);
  return res.value;
}

// ─────────────────────────────────────────────────────────────
// Briques de schéma
// ─────────────────────────────────────────────────────────────

/** « » et null → undefined ; les chaînes sont rognées. */
const blankToUndefined = (v: unknown) => {
  if (v === null) return undefined;
  if (typeof v === "string") return v.trim() === "" ? undefined : v.trim();
  return v;
};

/** « » et null → null (effacer) ; absent → undefined ; les chaînes sont rognées. */
const blankToNull = (v: unknown) => {
  if (v === null) return null;
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  return v;
};

const text = (max: number, tooLong: string) => z.string({ error: "Valeur invalide." }).max(max, tooLong);

const GSC_ERROR = "La propriété Search Console est invalide (ex. sc-domain:exemple.com ou https://exemple.com/).";
const gscProperty = z
  .string({ error: GSC_ERROR })
  .max(300, "La propriété Search Console est trop longue (300 caractères au plus).")
  .refine((v) => {
    if (/^sc-domain:[a-z0-9.-]+$/i.test(v)) return true;
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, GSC_ERROR);

const GA4_ERROR = "L'identifiant de propriété GA4 est invalide (4 à 15 chiffres, ex. 123456789).";
const ga4PropertyId = z
  .string({ error: GA4_ERROR })
  .regex(/^(?:properties\/)?\d{4,15}$/i, GA4_ERROR)
  .transform((v) => v.replace(/^properties\//i, ""));

const UMAMI_ERROR = "L'identifiant du site Umami est invalide (un UUID, ex. 3f2a9c1e-…).";
const umamiWebsiteId = z
  .string({ error: UMAMI_ERROR })
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, UMAMI_ERROR)
  .transform((v) => v.toLowerCase());

const city = text(80, "La ville est trop longue (80 caractères au plus).");
const folderId = text(100, "Dossier invalide.");
const siteName = text(120, "Le nom est trop long (120 caractères au plus).");
const scopeValueText = text(300, "La valeur de la portée est trop longue (300 caractères au plus).");

const countrySchema = z
  .string({ error: "Le pays est un code à 2 lettres (ex. ci)." })
  .regex(/^[a-z]{2}$/i, "Le pays est un code à 2 lettres (ex. ci).")
  .transform((v) => v.toLowerCase());
const languageSchema = z
  .string({ error: "La langue est un code à 2 lettres (ex. fr)." })
  .regex(/^[a-z]{2}$/i, "La langue est un code à 2 lettres (ex. fr).")
  .transform((v) => v.toLowerCase());

const scopeEnum = z.enum(["DOMAIN", "SUBDOMAIN", "SUBFOLDER", "URL"], { error: "La portée est invalide." });
const DOMAIN_ERROR = "Le domaine est invalide (ex. exemple.com).";

/** Facultatif à la création : absent, « » ou null → null. */
const optionalNull = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional()).transform((v) => (v ?? null) as z.output<T> | null);

/** Facultatif à la modification : absent → undefined (ne pas toucher) ; « » ou null → null (effacer). */
const optionalPatch = <T extends z.ZodType>(schema: T) => z.preprocess(blankToNull, schema.nullable().optional());

// ─────────────────────────────────────────────────────────────
// Site
// ─────────────────────────────────────────────────────────────

export const siteCreateSchema = z
  .object({
    name: optionalNull(siteName),
    domain: z.string({ error: DOMAIN_ERROR }),
    scope: z.preprocess(blankToUndefined, scopeEnum.default("DOMAIN")),
    scopeValue: optionalNull(scopeValueText),
    country: z.preprocess(blankToUndefined, countrySchema.default(DEFAULT_COUNTRY)),
    language: z.preprocess(blankToUndefined, languageSchema.default(DEFAULT_LANGUAGE)),
    city: optionalNull(city),
    gscProperty: optionalNull(gscProperty),
    ga4PropertyId: optionalNull(ga4PropertyId),
    umamiWebsiteId: optionalNull(umamiWebsiteId),
    folderId: optionalNull(folderId),
  })
  .transform((v, ctx) => {
    const res = tryResolveSiteScope({ domain: v.domain, scope: v.scope, scopeValue: v.scopeValue });
    if (!res.ok) {
      ctx.addIssue({ code: "custom", path: [res.path], message: res.message });
      return z.NEVER;
    }
    return { ...v, ...res.value, name: v.name ?? res.value.domain };
  });

const NAME_EMPTY = "Le nom du site ne peut pas être vide.";

export const sitePatchSchema = z.object({
  name: z.preprocess((v) => (typeof v === "string" ? v.trim() : v), siteName.min(1, NAME_EMPTY).optional()),
  domain: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : v),
    z
      .string({ error: DOMAIN_ERROR })
      .refine((v) => normalizeDomain(v) !== null, DOMAIN_ERROR)
      .optional(),
  ),
  scope: scopeEnum.optional(),
  scopeValue: optionalPatch(scopeValueText),
  // Pays et langue sont obligatoires en base : « » ou null = ne pas toucher.
  country: z.preprocess(blankToUndefined, countrySchema.optional()),
  language: z.preprocess(blankToUndefined, languageSchema.optional()),
  city: optionalPatch(city),
  gscProperty: optionalPatch(gscProperty),
  ga4PropertyId: optionalPatch(ga4PropertyId),
  umamiWebsiteId: optionalPatch(umamiWebsiteId),
  folderId: optionalPatch(folderId),
});

export type SiteCreate = z.output<typeof siteCreateSchema>;
export type SitePatch = z.output<typeof sitePatchSchema>;

// ─────────────────────────────────────────────────────────────
// Concurrents, dossiers, archivage
// ─────────────────────────────────────────────────────────────

const COMPETITOR_ERROR = "Le domaine du concurrent est invalide.";

export const competitorCreateSchema = z.object({
  domain: z.string({ error: COMPETITOR_ERROR }).transform((v, ctx) => {
    const host = normalizeDomain(v);
    if (!host) {
      ctx.addIssue({ code: "custom", message: COMPETITOR_ERROR });
      return z.NEVER;
    }
    return host;
  }),
  name: optionalNull(text(80, "Le nom du concurrent est trop long (80 caractères au plus).")),
});

export const folderNameSchema = z.object({
  name: z
    .string({ error: "Donnez un nom au dossier." })
    .trim()
    .min(1, "Donnez un nom au dossier.")
    .max(60, "Le nom du dossier est trop long (60 caractères au plus)."),
});

export const folderOrderSchema = z.object({
  ids: z.array(z.string().min(1), { error: "La liste des dossiers est invalide." }).max(500, "Trop de dossiers."),
});

export const archiveSchema = z.object({
  archived: z.boolean({ error: "Indiquez si le site est archivé (true ou false)." }),
});

export type CompetitorCreate = z.output<typeof competitorCreateSchema>;
export type FolderName = z.output<typeof folderNameSchema>;
export type FolderOrder = z.output<typeof folderOrderSchema>;
