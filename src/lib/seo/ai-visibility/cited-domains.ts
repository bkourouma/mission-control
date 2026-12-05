/**
 * « Sites cités par les IA » : domaines les plus cités EN SOURCE, toutes réponses confondues (pas seulement votre site et vos
 * concurrents suivis). Sert à repérer où obtenir une mention. Fonctions pures ; les sources stockées sont une donnée non fiable.
 */
import { hostMatchesDomain, normalizeDomain } from "../../dataforseo/domain";
import type { CitedDomainRow, CitedDomainsSummary } from "./types";

export const MAX_CITED_DOMAINS = 20;

/** Hôtes d'une réponse : le JSON `sources` est lu avec prudence (illisible → aucune source), un hôte compte une fois par réponse. */
export function hostsOfSources(rawSources: string | null | undefined): string[] {
  if (!rawSources) return [];
  let value: unknown;
  try {
    value = JSON.parse(rawSources);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const hosts = new Set<string>();
  for (const s of value) {
    if (typeof s !== "object" || s === null) continue;
    const raw = (s as { host?: unknown }).host;
    const host = typeof raw === "string" ? normalizeDomain(raw) : "";
    if (host) hosts.add(host);
  }
  return [...hosts];
}

/**
 * @param answers une entrée par réponse OK : la liste de ses hôtes (déjà dédoublonnée ou non)
 * Un hôte égal au site ou à un de ses sous-domaines compte pour le site ; idem pour un concurrent suivi.
 */
export function aggregateCitedDomains(input: { answers: string[][]; siteDomain: string; competitorDomains: string[]; runs: number; limit?: number }): CitedDomainsSummary {
  const site = normalizeDomain(input.siteDomain);
  const competitors = [...new Set(input.competitorDomains.map((d) => normalizeDomain(d)).filter((d) => d && d !== site))];
  const counts = new Map<string, number>();
  for (const hosts of input.answers) {
    const perAnswer = new Set<string>();
    for (const raw of hosts) {
      const host = normalizeDomain(raw);
      if (!host) continue;
      if (site && hostMatchesDomain(host, site)) perAnswer.add(site);
      else perAnswer.add(competitors.find((c) => hostMatchesDomain(host, c)) ?? host);
    }
    for (const d of perAnswer) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const total = input.answers.length;
  const rows: CitedDomainRow[] = [...counts.entries()]
    .map(([domain, answers]) => ({
      domain,
      answers,
      sharePercent: total === 0 ? null : Math.round((answers / total) * 1000) / 10,
      isSite: domain === site,
      isCompetitor: competitors.includes(domain),
    }))
    .sort((a, b) => b.answers - a.answers || a.domain.localeCompare(b.domain))
    .slice(0, input.limit ?? MAX_CITED_DOMAINS);
  return { rows, totalAnswers: total, runs: input.runs };
}
