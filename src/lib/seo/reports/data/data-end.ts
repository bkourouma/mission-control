/**
 * Fin de données des rapports : Google livre ses chiffres avec quelques jours de retard (Search Console 2 à 3 jours, GA4
 * environ un jour). Une période de rapport qui dépasse le dernier jour livré comparerait une fenêtre courante incomplète à une
 * fenêtre précédente complète (baisse fictive). Ce module applique la règle partagée `shiftWindowsToDataEnd` aux fenêtres d'un
 * bloc, et fait annoncer la phrase de fin de données UNE SEULE FOIS par rapport et par source.
 *
 *  - à jour, ou aucune donnée : fenêtres inchangées, aucune phrase ;
 *  - retard de 1 à 3 jours : les deux fenêtres sont décalées du même nombre de jours, phrase « Données jusqu'au … » ;
 *  - retard de plus de 3 jours (collecte arrêtée) : fenêtres inchangées, `stale` vrai, phrase « aucune donnée plus récente » ;
 *    l'appelant retire alors la comparaison (elle serait fausse).
 */
import { dataEndNote, sourceStoppedNote, shiftWindowsToDataEnd } from "@/lib/seo/data-end";
import type { IsoDate } from "@/lib/seo/types";
import type { ReportPeriod } from "../types";
import type { ResolveContext, ResolvedDataEnd } from "./types";

export type DataEndSource = "gsc" | "ga4";

const STOPPED_LABELS: Record<DataEndSource, string> = { gsc: "Search Console", ga4: "Google Analytics 4" };

export interface ReportWindows {
  current: ReportPeriod;
  previous: ReportPeriod | null;
  /** Collecte arrêtée : fenêtres inchangées, comparaison à retirer par l'appelant. */
  stale: boolean;
  /** Dernier jour livré (null : aucune donnée). */
  latest: IsoDate | null;
  /** Phrase de fin de données à afficher (via `announce`), null si rien à dire. */
  phrase: string | null;
}

/**
 * Lecture faite une seule fois par rapport quand le contexte porte l'état partagé ; sans état (appel direct d'un bloc), elle est
 * refaite à chaque appel. Une lecture en échec n'est pas conservée : le bloc suivant la retente.
 */
export function readOnce<T>(ctx: ResolveContext, key: string, load: () => Promise<T>): Promise<T> {
  const state = ctx.dataEnd;
  if (!state) return load();
  const cached = state.cache.get(key);
  if (cached) return cached as Promise<T>;
  const pending = load();
  state.cache.set(key, pending);
  pending.catch(() => {
    if (state.cache.get(key) === pending) state.cache.delete(key);
  });
  return pending;
}

/** Fenêtres d'un bloc ramenées au dernier jour livré de la source (voir l'en-tête du fichier). */
export async function reportWindows(
  ctx: ResolveContext,
  source: DataEndSource,
  current: ReportPeriod,
  previous: ReportPeriod | null,
  loadLatest: () => Promise<IsoDate | null>,
): Promise<ReportWindows> {
  const latest = await readOnce(ctx, `latest:${source}`, loadLatest);
  const shifted = shiftWindowsToDataEnd(
    { from: current.start, to: current.end },
    previous ? { from: previous.start, to: previous.end } : null,
    latest,
  );
  if (shifted.stale && shifted.dataEnd.latest) {
    return { current, previous, stale: true, latest: shifted.dataEnd.latest, phrase: sourceStoppedNote(STOPPED_LABELS[source], shifted.dataEnd.latest) };
  }
  if (!shifted.dataEnd.capped) return { current, previous, stale: false, latest, phrase: null };
  return {
    current: { start: shifted.current.from, end: shifted.current.to },
    previous: shifted.previous ? { start: shifted.previous.from, end: shifted.previous.to } : null,
    stale: false,
    latest,
    phrase: dataEndNote(shifted.dataEnd, "Google", STOPPED_LABELS[source]),
  };
}

/**
 * Champ `dataEnd` d'un bloc résolu : présent seulement quand la fenêtre a été décalée ou déclarée arrêtée, absent (aucune clé)
 * quand les données sont à jour. À étaler dans l'objet du bloc : `...dataEndField(win)`.
 */
export function dataEndField(win: ReportWindows): { dataEnd?: ResolvedDataEnd } {
  return win.phrase !== null && win.latest !== null ? { dataEnd: { day: win.latest, stale: win.stale, phrase: win.phrase } } : {};
}

/**
 * Renvoie la phrase la première fois qu'une source l'annonce dans un rapport, null ensuite (et null sans phrase). Sans état
 * partagé dans le contexte (appel direct d'un bloc), la phrase est toujours renvoyée.
 */
export function announce(ctx: ResolveContext, source: DataEndSource, phrase: string | null): string | null {
  if (phrase === null) return null;
  const state = ctx.dataEnd;
  if (!state) return phrase;
  const key = `${source}|${phrase}`;
  if (state.announced.has(key)) return null;
  state.announced.add(key);
  return phrase;
}

/**
 * Notes de fin de données d'un bloc, à placer en tête de ses notes. La phrase n'est dite qu'une fois par rapport et par source,
 * sur le premier bloc qui la porte ; à appeler SEULEMENT quand le bloc est assuré d'être rendu avec ses données.
 *  - pas de phrase : la note de couverture habituelle ;
 *  - phrase dite ici : la phrase, puis la couverture seulement si la période commence avant le premier jour importé ;
 *  - phrase déjà dite : couverture limitée au début de période, sauf collecte arrêtée où le bloc garde sa note de couverture
 *    habituelle (sans elle il n'aurait aucune mention).
 */
export function endNotes(
  ctx: ResolveContext,
  source: DataEndSource,
  win: ReportWindows,
  coverage: string | null,
  coverageStart: string | null,
): Array<string | null> {
  if (win.phrase === null) return [coverage];
  const said = announce(ctx, source, win.phrase);
  if (said !== null) return [said, coverageStart];
  return [win.stale ? coverage : coverageStart];
}
