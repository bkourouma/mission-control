import { isGoogleHost } from "@/lib/dataforseo/domain";
import type { ParsedBlock, ParsedSerp } from "@/lib/dataforseo/serp-parse";
import {
  TOP10_MAX_BLOCS,
  TOP10_MAX_DOMAINES_BLOC,
  TOP10_MAX_EXTRAIT,
  TOP10_MAX_RESULTATS,
  TOP10_MAX_TITRE,
  TOP10_MAX_URL,
  estTypeBlocSerp,
  type BlocSerp,
  type PageSerpTop10,
  type ResultatTop10,
} from "./types";

/**
 * Passage de la réponse SERP déjà payée (ParsedSerp) à la 1re page enregistrée, et lecture des colonnes JSON de SerpCheck / SeoRankCheck.
 * Pur : aucun accès base ni réseau. Toute lecture est défensive (jamais d'exception).
 */

function enregistrement(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function texte(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim().slice(0, max).trim();
  return t === "" ? null : t;
}

function nombre(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function domaineNormalise(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase().replace(/^www\./, "") : "";
}

function positionValide(v: unknown): number | null {
  const n = nombre(v);
  return n !== null && Number.isInteger(n) && n >= 1 && n <= TOP10_MAX_RESULTATS ? n : null;
}

function domainesBloc(v: unknown): string[] {
  const out: string[] = [];
  if (!Array.isArray(v)) return out;
  for (const d of v) {
    const dom = domaineNormalise(d);
    if (dom && !out.includes(dom)) out.push(dom);
    if (out.length >= TOP10_MAX_DOMAINES_BLOC) break;
  }
  return out;
}

function parRang(a: BlocSerp, b: BlocSerp): number {
  if (a.rang === null && b.rang === null) return 0;
  if (a.rang === null) return 1;
  if (b.rang === null) return -1;
  return a.rang - b.rang;
}

/** 1re page d'une réponse analysée : top 10 naturel et blocs situés au plus tard après le 10e résultat. */
export function analyserPageSerp(parsed: ParsedSerp): PageSerpTop10 {
  const top10: ResultatTop10[] = [];
  for (const o of parsed.organic ?? []) {
    if (top10.length >= TOP10_MAX_RESULTATS) break;
    if (!Number.isInteger(o.rank) || o.rank < 1 || o.rank > TOP10_MAX_RESULTATS) continue;
    const rawUrl = texte(o.url, TOP10_MAX_URL);
    const url = rawUrl && !isGoogleHost(rawUrl) ? rawUrl : null;
    if (!o.domain && !url) continue;
    top10.push({
      position: o.rank,
      domaine: domaineNormalise(o.domain),
      url,
      titre: texte(o.title, TOP10_MAX_TITRE),
      extrait: texte(o.description, TOP10_MAX_EXTRAIT),
      rangAbsolu: o.absoluteRank ?? null,
    });
  }
  top10.sort((a, b) => a.position - b.position);

  const rangs = top10.map((r) => r.rangAbsolu).filter((r): r is number => r !== null);
  const limite = rangs.length > 0 ? Math.max(...rangs) : null;
  const blocs: BlocSerp[] = [];
  for (const b of (parsed.blocks ?? []) as ParsedBlock[]) {
    if (limite !== null && b.absoluteRank !== null && b.absoluteRank > limite) continue;
    blocs.push({ type: b.type, rang: b.absoluteRank, domaines: domainesBloc(b.domains) });
  }
  blocs.sort(parRang);
  return { top10, blocs: blocs.slice(0, TOP10_MAX_BLOCS) };
}

/** Colonnes JSON de SerpCheck : `results` reste lisible par la lecture héritée (position, domain, url, title). */
export function serialiserPageSerp(page: PageSerpTop10): { results: string; blocs: string } {
  const results = page.top10.map((r) => {
    const o: Record<string, unknown> = { position: r.position, domain: r.domaine, url: r.url ?? "", title: r.titre ?? "" };
    if (r.extrait) o.snippet = r.extrait;
    if (r.rangAbsolu !== null) o.rangAbsolu = r.rangAbsolu;
    return o;
  });
  const blocs = page.blocs.map((b) => ({ type: b.type, rang: b.rang, domaines: b.domaines }));
  return { results: JSON.stringify(results), blocs: JSON.stringify(blocs) };
}

function parserJson(s: string | null | undefined): unknown {
  if (typeof s !== "string" || s.trim() === "") return null;
  try {
    return JSON.parse(s) as unknown;
  } catch {
    return null;
  }
}

function blocDepuisEntree(e: unknown): BlocSerp | null {
  const r = enregistrement(e);
  if (!r || !estTypeBlocSerp(r.type)) return null;
  const rang = nombre(r.rang);
  return { type: r.type, rang: rang !== null && rang >= 0 ? rang : null, domaines: domainesBloc(r.domaines) };
}

/** Relit les colonnes `results` et `blocs` d'une ligne SerpCheck (y compris une ligne héritée sans extrait ni blocs). */
export function lirePageSerp(results: string | null | undefined, blocs: string | null | undefined): PageSerpTop10 {
  const top10: ResultatTop10[] = [];
  const brut = parserJson(results);
  if (Array.isArray(brut)) {
    for (const e of brut) {
      const r = enregistrement(e);
      if (!r) continue;
      const position = positionValide(r.position);
      if (position === null) continue;
      const domaine = domaineNormalise(r.domain);
      const url = texte(r.url, TOP10_MAX_URL);
      if (!domaine && !url) continue;
      const rang = nombre(r.rangAbsolu);
      top10.push({
        position,
        domaine,
        url,
        titre: texte(r.title, TOP10_MAX_TITRE),
        extrait: texte(r.snippet, TOP10_MAX_EXTRAIT),
        rangAbsolu: rang !== null && rang >= 0 ? rang : null,
      });
    }
  }
  top10.sort((a, b) => a.position - b.position);

  const listeBlocs: BlocSerp[] = [];
  const brutBlocs = parserJson(blocs);
  if (Array.isArray(brutBlocs)) {
    for (const e of brutBlocs) {
      const b = blocDepuisEntree(e);
      if (b) listeBlocs.push(b);
    }
  }
  listeBlocs.sort(parRang);
  return { top10: top10.slice(0, TOP10_MAX_RESULTATS), blocs: listeBlocs.slice(0, TOP10_MAX_BLOCS) };
}

/** Replie `SeoRankCheck.results` (JSON `[rang, domaine, url?]`) en top 10 « réduit » : ni titre ni extrait, rang absolu inconnu. */
export function resultatsDepuisRankResults(results: string | null | undefined): ResultatTop10[] {
  const brut = parserJson(results);
  const out: ResultatTop10[] = [];
  if (!Array.isArray(brut)) return out;
  for (const e of brut) {
    if (!Array.isArray(e)) continue;
    const position = positionValide(e[0]);
    if (position === null) continue;
    const domaine = domaineNormalise(e[1]);
    const url = texte(e[2], TOP10_MAX_URL);
    if (!domaine && !url) continue;
    out.push({ position, domaine, url, titre: null, extrait: null, rangAbsolu: null });
  }
  out.sort((a, b) => a.position - b.position);
  return out.slice(0, TOP10_MAX_RESULTATS);
}

/** Replie `SeoRankCheck.features` et `featureHolders` en blocs « réduits » (rang inconnu, domaines = occupants). */
export function blocsDepuisFeatures(features: string | null | undefined, featureHolders: string | null | undefined): BlocSerp[] {
  const liste = parserJson(features);
  if (!Array.isArray(liste)) return [];
  const occupants = enregistrement(parserJson(featureHolders)) ?? {};
  const out: BlocSerp[] = [];
  for (const f of liste) {
    if (!estTypeBlocSerp(f) || out.some((b) => b.type === f)) continue;
    out.push({ type: f, rang: null, domaines: domainesBloc(occupants[f]) });
    if (out.length >= TOP10_MAX_BLOCS) break;
  }
  return out;
}
