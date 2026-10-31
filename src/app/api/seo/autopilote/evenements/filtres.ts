import { HttpError } from "@/lib/http";
import { AUTOPILOT_EVENT_TYPES, EVENT_SEVERITIES, type AutopilotEventType, type EventSeverity } from "@/lib/seo/autopilote/types";

/** Analyse pure des paramètres d'URL du journal des actions (aucun accès à la base). */

export const LIMITE_PAR_DEFAUT = 50;
export const LIMITE_MAX = 200;
const SEPARATEUR_CURSEUR = "~";
const IDENTIFIANT = /^[A-Za-z0-9_-]{1,64}$/;

function listeBrute(params: URLSearchParams, nom: string): string[] | undefined {
  const valeurs = params
    .getAll(nom)
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v) => v !== "");
  return valeurs.length === 0 ? undefined : [...new Set(valeurs)];
}

function listeValidee<T extends string>(params: URLSearchParams, nom: string, autorisees: readonly T[]): T[] | undefined {
  const valeurs = listeBrute(params, nom);
  if (!valeurs) return undefined;
  const inconnue = valeurs.find((v) => !(autorisees as readonly string[]).includes(v));
  if (inconnue !== undefined) {
    throw new HttpError(400, `Valeur inconnue pour « ${nom} » : ${inconnue.slice(0, 60)}. Valeurs admises : ${autorisees.join(", ")}.`);
  }
  return valeurs as T[];
}

/** Jour AAAA-MM-JJ réel (le 31 février est refusé) lu en UTC ; `fin` = dernière milliseconde du jour. */
function jour(params: URLSearchParams, nom: string, fin: boolean): Date | undefined {
  const brut = params.get(nom)?.trim();
  if (brut === undefined || brut === "") return undefined;
  const debut = /^\d{4}-\d{2}-\d{2}$/.test(brut) ? new Date(`${brut}T00:00:00.000Z`) : null;
  if (!debut || Number.isNaN(debut.getTime()) || debut.toISOString().slice(0, 10) !== brut) {
    throw new HttpError(400, `Le paramètre « ${nom} » doit être un jour valide au format AAAA-MM-JJ.`);
  }
  return fin ? new Date(debut.getTime() + 24 * 3_600_000 - 1) : debut;
}

export interface CurseurEvenement {
  createdAt: Date;
  /** Identifiant du dernier événement de la page précédente (départage les dates identiques) ; null si le curseur est une simple date. */
  id: string | null;
}

export const construireCurseur = (e: { createdAt: Date; id: string }): string => `${e.createdAt.toISOString()}${SEPARATEUR_CURSEUR}${e.id}`;

function curseur(params: URLSearchParams): CurseurEvenement | undefined {
  const brut = params.get("before")?.trim();
  if (brut === undefined || brut === "") return undefined;
  const [date = "", ...reste] = brut.split(SEPARATEUR_CURSEUR);
  const id = reste.join(SEPARATEUR_CURSEUR);
  const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(date) ? new Date(date) : null;
  if (!d || Number.isNaN(d.getTime()) || (reste.length > 0 && !IDENTIFIANT.test(id))) {
    throw new HttpError(400, "Le paramètre « before » n'est pas un curseur valide : reprenez la valeur « nextBefore » de la réponse précédente.");
  }
  return { createdAt: d, id: id === "" ? null : id };
}

export interface FiltresEvenements {
  siteId: string | undefined;
  types: AutopilotEventType[] | undefined;
  severities: EventSeverity[] | undefined;
  from: Date | undefined;
  to: Date | undefined;
  before: CurseurEvenement | undefined;
  limit: number;
}

/** Analyse `site`, `type`, `gravite`, `du`, `au`, `before`, `limit`. Valeur inconnue ou invalide : HttpError 400 ; `limit` est borné à [1, 200]. */
export function analyserFiltres(params: URLSearchParams): FiltresEvenements {
  const sites = listeBrute(params, "site");
  if (sites && sites.length > 1) throw new HttpError(400, "Le paramètre « site » n'accepte qu'un seul site à la fois.");
  const siteId = sites?.[0];
  if (siteId !== undefined && !IDENTIFIANT.test(siteId)) throw new HttpError(400, "Le paramètre « site » n'est pas un identifiant de site valide.");

  const brutLimit = params.get("limit")?.trim();
  if (brutLimit !== undefined && brutLimit !== "" && !/^-?\d{1,9}$/.test(brutLimit)) throw new HttpError(400, "Le paramètre « limit » doit être un nombre entier.");
  const limit = Math.min(LIMITE_MAX, Math.max(1, brutLimit ? Number(brutLimit) : LIMITE_PAR_DEFAUT));

  const from = jour(params, "du", false);
  const to = jour(params, "au", true);
  if (from && to && from.getTime() > to.getTime()) throw new HttpError(400, "La date de début (« du ») doit précéder la date de fin (« au »).");

  return {
    siteId,
    types: listeValidee(params, "type", AUTOPILOT_EVENT_TYPES),
    severities: listeValidee(params, "gravite", EVENT_SEVERITIES),
    from,
    to,
    before: curseur(params),
    limit,
  };
}
