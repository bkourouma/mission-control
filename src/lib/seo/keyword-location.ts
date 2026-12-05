import { DataForSeoNotConfiguredError } from "@/lib/dataforseo/errors";
import { tryCreateDataForSeoClient } from "@/lib/dataforseo/client";
import { createPrismaSpendLedger } from "@/lib/dataforseo/spend-prisma";
import { sharedLocationsCache, type LocationsCache } from "@/lib/dataforseo/locations-cache";
import { locationDisplayLabel, matchLocation, type DataForSeoLocation } from "@/lib/dataforseo/locations";
import { HttpError } from "@/lib/http";

/**
 * Suivi par ville : résolution d'un nom de ville saisi (« Abidjan ») vers un lieu DataForSEO du pays du site.
 * La liste des lieux d'un pays (appel gratuit) est mise en cache 7 jours ; les appels simultanés sont dédoublonnés.
 */

export interface CityPlace {
  locationCode: number;
  locationLabel: string;
}

/** Longueur maximale d'un nom de ville saisi. */
export const CITY_MAX_LENGTH = 120;

export const CITY_NOT_CONFIGURED_MESSAGE = "La recherche de ville n'est pas disponible : DataForSEO n'est pas configuré sur ce serveur.";

export const CITY_COUNTRY_UNKNOWN_MESSAGE = "Le pays de ce site n'est pas renseigné : indiquez-le dans les paramètres avant de choisir une ville.";

/** Pays utilisable pour chercher une ville : code ISO à deux lettres, hors « zz » (pays inconnu). */
export const isKnownCountry = (iso: string | null | undefined): boolean => /^[a-z]{2}$/.test((iso ?? "").trim().toLowerCase()) && (iso ?? "").trim().toLowerCase() !== "zz";

export interface CityResolverDeps {
  /** Client DataForSEO ; par défaut celui du serveur (null s'il n'est pas configuré). */
  client?: { locations: { list(countryIsoCode?: string): Promise<DataForSeoLocation[]> } } | null;
  cache?: LocationsCache;
}

/** Nom français d'un pays (« Côte d'Ivoire ») depuis son code ISO ; le code lui-même si le nom est inconnu. */
export function countryLabelFor(iso: string): string {
  const code = iso.trim().toUpperCase();
  if (code === "ZZ") return code;
  try {
    const name = new Intl.DisplayNames(["fr"], { type: "region" }).of(code);
    if (name && name !== code) return name.replace(/’/g, "'");
  } catch {
    // code invalide : repli ci-dessous
  }
  return code;
}

function defaultClient(): CityResolverDeps["client"] {
  return tryCreateDataForSeoClient({ ledger: createPrismaSpendLedger() });
}

/**
 * Lieu DataForSEO d'une ville du pays `countryIso`. Ville vide = null (lieu du site). Erreurs claires (HttpError) : ville
 * introuvable (400), ville ambiguë (400), DataForSEO non configuré (503) ou injoignable (502). Aucune écriture, aucun coût.
 */
export async function resolveCityPlace(countryIso: string, city: string | null | undefined, deps: CityResolverDeps = {}): Promise<CityPlace | null> {
  const name = (city ?? "").replace(/\s+/g, " ").trim();
  if (!name) return null;
  if (name.length > CITY_MAX_LENGTH) throw new HttpError(400, `Le nom de la ville compte ${CITY_MAX_LENGTH} caractères au plus.`);
  if (!isKnownCountry(countryIso)) throw new HttpError(400, CITY_COUNTRY_UNKNOWN_MESSAGE);
  const client = deps.client === undefined ? defaultClient() : deps.client;
  if (!client) throw new HttpError(503, CITY_NOT_CONFIGURED_MESSAGE);

  const iso = countryIso.trim().toLowerCase();
  let locations: DataForSeoLocation[];
  try {
    locations = await (deps.cache ?? sharedLocationsCache).get(iso, () => client.locations.list(iso.toUpperCase()));
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof DataForSeoNotConfiguredError) throw new HttpError(503, CITY_NOT_CONFIGURED_MESSAGE);
    throw new HttpError(502, "La recherche de ville a échoué : DataForSEO ne répond pas. Réessayez dans un instant.");
  }

  const country = countryLabelFor(iso);
  const match = matchLocation(locations, name);
  if (match.status === "none") {
    throw new HttpError(400, `Ville « ${name} » introuvable dans le pays du site (${country}) : vérifiez l'orthographe.`);
  }
  if (match.status === "ambiguous") {
    const options = match.candidates.slice(0, 4).map((l) => `« ${locationDisplayLabel(l, country)} »`).join(", ");
    throw new HttpError(400, `Plusieurs lieux portent le nom « ${name} » (${options}) : précisez la ville avec sa région, par exemple « ${name}, Région ».`);
  }
  return { locationCode: match.location.code, locationLabel: locationDisplayLabel(match.location, country) };
}
