/**
 * Analyseur PUR et tolérant de robots.txt (lot 2, audit technique). Aucune dépendance, aucune entrée-sortie.
 * Tolère le BOM, les fins de ligne CRLF/CR, les commentaires (#), les lignes vides et la casse des directives.
 */

export const KNOWN_ROBOTS_DIRECTIVES = ["user-agent", "allow", "disallow", "sitemap", "crawl-delay", "host", "clean-param", "noindex"] as const;
export type RobotsDirective = (typeof KNOWN_ROBOTS_DIRECTIVES)[number];

export type RobotsRule = { type: "allow" | "disallow"; path: string };

export type RobotsGroup = {
  agents: string[]; // noms d'agents tels qu'écrits
  rules: RobotsRule[];
  crawlDelay: string | null; // première valeur Crawl-delay du groupe
};

export type RobotsInvalidLine = {
  line: number; // numéro de ligne (à partir de 1)
  text: string; // ligne tronquée à 200 caractères
  reason: "directive-inconnue" | "valeur-manquante" | "sans-deux-points" | "regle-sans-agent";
};

export type ParsedRobots = {
  groups: RobotsGroup[];
  sitemaps: string[];
  crawlDelays: { line: number; agent: string | null; value: string }[];
  hosts: string[];
  invalidLines: RobotsInvalidLine[];
  looksLikeHtml: boolean; // le contenu ressemble à une page HTML renvoyée à la place du fichier
};

const MAX_LINE_TEXT = 200;

function truncate(text: string): string {
  return text.length > MAX_LINE_TEXT ? text.slice(0, MAX_LINE_TEXT) : text;
}

export function parseRobotsTxt(text: string): ParsedRobots {
  const result: ParsedRobots = { groups: [], sitemaps: [], crawlDelays: [], hosts: [], invalidLines: [], looksLikeHtml: false };
  const clean = (text ?? "").replace(/^﻿/, "");
  result.looksLikeHtml = /^\s*<(!doctype|html|head)/i.test(clean);
  if (result.looksLikeHtml) return result;

  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  const lines = clean.split(/\r\n|\r|\n/);
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) return;
    const colon = line.indexOf(":");
    if (colon < 0) {
      result.invalidLines.push({ line: lineNo, text: truncate(line), reason: "sans-deux-points" });
      return;
    }
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!(KNOWN_ROBOTS_DIRECTIVES as readonly string[]).includes(name)) {
      result.invalidLines.push({ line: lineNo, text: truncate(line), reason: "directive-inconnue" });
      return;
    }
    // Allow / Disallow à valeur vide sont légitimes (« Disallow: » = tout autorisé) ; les autres directives exigent une valeur.
    if (!value && name !== "allow" && name !== "disallow") {
      result.invalidLines.push({ line: lineNo, text: truncate(line), reason: "valeur-manquante" });
      return;
    }
    if (name === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelay: null };
        result.groups.push(current);
      }
      current.agents.push(value);
      lastWasAgent = true;
      return;
    }
    if (name === "sitemap") {
      result.sitemaps.push(value); // indépendant des groupes
      return;
    }
    if (name === "host") {
      result.hosts.push(value);
      return;
    }
    lastWasAgent = false;
    if (!current) {
      result.invalidLines.push({ line: lineNo, text: truncate(line), reason: "regle-sans-agent" });
      return;
    }
    if (name === "allow" || name === "disallow") current.rules.push({ type: name, path: value });
    else if (name === "crawl-delay") {
      if (current.crawlDelay === null) current.crawlDelay = value;
      result.crawlDelays.push({ line: lineNo, agent: current.agents[0] ?? null, value });
    }
    // clean-param et noindex : directive connue, rien à retenir.
  });
  return result;
}

function groupsFor(parsed: ParsedRobots, agent: string): RobotsGroup[] {
  const wanted = agent.trim().toLowerCase();
  return parsed.groups.filter((g) => g.agents.some((a) => a.trim().toLowerCase() === wanted));
}

/**
 * Vrai si le groupe dédié à l'agent (insensible à la casse ; à défaut le groupe « * ») interdit « / »
 * (Disallow: / sans Allow: / dans le même groupe). Plusieurs groupes du même agent sont fusionnés.
 */
export function isAgentFullyBlocked(parsed: ParsedRobots, agent: string): boolean {
  let groups = groupsFor(parsed, agent);
  if (groups.length === 0) groups = groupsFor(parsed, "*");
  if (groups.length === 0) return false;
  const rules = groups.flatMap((g) => g.rules);
  const disallowsAll = rules.some((r) => r.type === "disallow" && r.path === "/");
  const allowsAll = rules.some((r) => r.type === "allow" && r.path === "/");
  return disallowsAll && !allowsAll;
}
