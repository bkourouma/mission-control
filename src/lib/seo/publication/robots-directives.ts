/**
 * Lecture des directives d'indexation (en-tête `X-Robots-Tag` et balise meta robots). Logique pure, sans réseau.
 *
 * Le récupérateur joint les en-têtes répétés par « , » : `X-Robots-Tag: bingbot: nofollow` suivi de `X-Robots-Tag: noindex`
 * arrive sous la forme « bingbot: nofollow, noindex ». On ne peut plus savoir si ce `noindex` vise bingbot seul ou tous les
 * robots : il est alors retenu (prudence : on ne déclare jamais indexable une page qui ne l'est peut-être pas) et signalé `ambiguous`.
 */
import { hasRobotsDirective } from "@/lib/seo/audit/checks-logic-helpers";

/** Directives de la forme « nom: valeur » : leur nom n'est pas celui d'un robot. */
const DIRECTIVES_WITH_VALUE = new Set(["unavailable_after", "max-snippet", "max-image-preview", "max-video-preview"]);
const GOOGLE_AGENTS = new Set(["googlebot", "mission-control-audit", "missioncontrolaudit"]);

export interface IndexingVerdict {
  /** L'indexation par Google est interdite (ou l'est peut-être, voir `ambiguous`). */
  blocked: boolean;
  /** Le seul motif de blocage est une directive dont la portée est incertaine. */
  ambiguous: boolean;
}

/** Date limite d'une directive `unavailable_after`. Les formats RFC 822 et 850 contiennent une virgule : la suite est recollée. */
function unavailableAfter(directive: string, nextPart: string | undefined): number | null {
  const m = /^unavailable_after\s*:\s*(.+)$/.exec(directive);
  if (!m) return null;
  for (const text of [m[1], `${m[1]},${nextPart ?? ""}`]) {
    const time = Date.parse(text.trim().toUpperCase());
    if (Number.isFinite(time)) return time;
  }
  return null;
}

/** Analyse une valeur `X-Robots-Tag` (éventuellement fusionnée) ou le contenu d'une balise meta robots. */
export function readIndexingDirectives(raw: string | null | undefined, now: Date = new Date()): IndexingVerdict {
  const parts = (raw ?? "").toLowerCase().split(",");
  let agent: "all" | "google" | "other" = "all";
  let ambiguous = false;

  for (const [i, part] of parts.entries()) {
    let directive = part.trim();
    let justNamed = false;
    const named = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(directive);
    if (named && !DIRECTIVES_WITH_VALUE.has(named[1])) {
      agent = GOOGLE_AGENTS.has(named[1]) ? "google" : "other";
      directive = named[2].trim();
      justNamed = true;
    }
    if (!directive) continue;
    const until = unavailableAfter(directive, parts[i + 1]);
    const forbids =
      hasRobotsDirective(directive, "noindex") ||
      hasRobotsDirective(directive, "none") ||
      (until !== null && until <= now.getTime());
    if (!forbids) continue;
    if (agent !== "other") return { blocked: true, ambiguous: false };
    if (!justNamed) ambiguous = true;
  }
  return { blocked: ambiguous, ambiguous };
}
