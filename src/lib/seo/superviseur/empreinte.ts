import { createHash } from "node:crypto";
import type { RecommendationSource } from "./types";

/**
 * Empreinte stable d'une recommandation : hachage de `site + source + clé normalisée`. La clé est propre à chaque source
 * (règle + sujet, type de contrôle + page…). Deux passages qui voient la même situation produisent la même empreinte,
 * quels que soient la casse, les accents, les espaces, le fragment d'URL ou la barre finale.
 */

/** Longueur maximale d'une clé normalisée : au-delà, elle est tronquée (l'empreinte reste un hachage de 32 caractères). */
const KEY_MAX_CHARS = 500;

/** Normalise une clé : minuscules, sans accents, espaces réduits, fragment d'URL et barres finales retirés. */
export function normalizeKey(raw: string): string {
  let s = raw.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  const hash = s.indexOf("#");
  if (hash >= 0) s = s.slice(0, hash).trimEnd();
  s = s.replace(/\/+$/, "");
  return s.slice(0, KEY_MAX_CHARS);
}

/** Assemble plusieurs morceaux (règle, page, mot-clé…) en une clé : chaque morceau est normalisé, vides écartés. */
export function keyOf(...parts: ReadonlyArray<string | null | undefined>): string {
  return parts
    .map((p) => (p ? normalizeKey(p) : ""))
    .filter((p) => p !== "")
    .join("|");
}

/** Empreinte (32 caractères hexadécimaux) de `site + source + clé`. */
export function fingerprintOf(input: { siteId: string; source: RecommendationSource; key: string }): string {
  const material = `${input.siteId}\n${input.source}\n${normalizeKey(input.key)}`;
  return createHash("sha256").update(material).digest("hex").slice(0, 32);
}
