/**
 * Contrôle des chemins protégés, sans IA : décide si les fichiers d'une pull request touchent un chemin protégé.
 * Fait avant tout run de vérification et refait à la fusion. En cas de doute, c'est une violation.
 */
import { ALWAYS_ALLOWED_PATHS } from "./types";

/** Fichier modifié par une PR ; `previousPath` est l'ancien nom en cas de renommage. */
export interface ChangedFile {
  path: string;
  previousPath?: string | null;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
/** Caractères de format invisibles (largeur nulle, marques directionnelles, etc.) : refusés. */
const FORMAT_CHARS = /\p{Cf}/u;
const COMBINING_MARKS = /\p{M}/gu;

/**
 * Motifs intégrés : toujours appliqués (même si la liste `patterns` est vide ou ne les contient pas)
 * et prioritaires sur la liste des chemins autorisés. Un agent ne modifie pas sa propre configuration,
 * ses consignes, les crochets git, les workflows, ni les pages légales et de paiement.
 */
export const BUILTIN_PROTECTED_PATTERNS: readonly string[] = [
  // configuration et consignes des agents, crochets git, intégration continue
  ".claude/**", "**/.claude/**", ".mcp.json", "**/.mcp.json", ".claude.json", "**/.claude.json",
  "**/CLAUDE*.md", "**/AGENTS*.md", ".husky/**", "**/.husky/**", ".gitmodules", ".gitattributes",
  ".github/**", "**/.github/**",
  // dépendances, build, déploiement, base de données, secrets : à tous les niveaux (sous-dossiers de monorepo compris)
  "**/package.json", "**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock", "**/bun.lock*", "**/Dockerfile*", "**/docker-compose*",
  "**/.env*", "**/next.config.*", "**/middleware.*", "**/proxy.ts", "**/prisma/**", "**/migrations/**", "**/*.sql", "**/.npmrc",
  "**/vercel.json", "**/netlify.toml",
  // configuration du serveur, des redirections et des en-têtes, fonctions serveur, scripts et automatisation : du code ou de la configuration, jamais du contenu
  "**/.htaccess", "**/_redirects", "**/_headers", "**/wrangler.toml", "**/Makefile", "scripts/**", "**/netlify/functions/**", "functions/**",
  "**/server/middleware/**", "**/.gitattributes",
  // pages légales et données personnelles, puis paiement
  ...[
    "mentions", "legal", "legal-notice", "politique-de-confidentialite", "politique-confidentialite", "confidentialite",
    "privacy", "rgpd", "gdpr", "donnees-personnelles", "cgu", "cgv", "conditions-utilisation", "conditions-generales",
    "disclaimer", "cookies",
    "paiement", "payment", "checkout", "billing", "webhook", "stripe", "paystack", "flutterwave", "cinetpay", "wave",
    "mobile-money",
  ].map((name) => `**/${name}*`),
];

/**
 * Normalise un chemin : NFKC (les caractères pleine largeur deviennent ASCII), `\` en `/`, sans `./` ni `/` initiaux,
 * sans `//`, `.` et `..` résolus sur le segment BRUT, sans accents, sans espaces ni points finaux par segment (Windows),
 * en minuscules.
 * Rend null si le chemin est vide, contient un caractère de contrôle ou invisible, si un segment n'est fait que de
 * points ou d'espaces (hors `.` et `..` exacts) ou si `..` sort de la racine.
 */
export function normalizePath(p: string): string | null {
  if (typeof p !== "string") return null;
  const s = p.normalize("NFKC").replace(/\\/g, "/");
  if (CONTROL_CHARS.test(s) || FORMAT_CHARS.test(s)) return null;
  const out: string[] = [];
  for (const raw of s.split("/")) {
    if (raw === "") continue;
    if (raw === ".") continue;
    if (raw === "..") {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    const seg = raw.normalize("NFD").replace(COMBINING_MARKS, "").normalize("NFC").toLowerCase();
    const trimmed = seg.replace(/[ .]+$/, "");
    if (trimmed === "") return null; // segment « ... », « .. » suivi d'espaces, ou fait d'espaces : ambigu, refusé
    out.push(trimmed);
  }
  return out.length === 0 ? null : out.join("/");
}

const regexCache = new Map<string, RegExp | null>();

/** Normalise un motif (mêmes règles que les chemins) ; un motif terminé par « / » vise tout ce qui est dessous. */
function normalizePattern(pattern: string): string | null {
  if (typeof pattern !== "string") return null;
  const trimmed = pattern.trim();
  if (trimmed === "") return null;
  const dir = /[\\/]$/.test(trimmed);
  const n = normalizePath(trimmed);
  if (n === null) return null;
  return dir ? `${n}/**` : n;
}

/**
 * Compile un motif normalisé en RegExp ancrée. Tous les caractères spéciaux sont échappés ; aucune
 * construction à quantificateurs imbriqués : le coût reste polynomial. Un motif qui ne compile pas
 * donne null et est ignoré par l'appelant (cela ne peut arriver que par une erreur interne, car le
 * texte est échappé) : l'ignorer n'autorise rien en soi, seul un motif protégé en moins réduit la protection.
 */
function compile(normalized: string, withChildren = false): RegExp | null {
  const key = `${withChildren ? "enfants" : "exact"}:${normalized}`;
  if (regexCache.has(key)) return regexCache.get(key) ?? null;
  let re = "";
  let i = 0;
  const n = normalized.length;
  while (i < n) {
    const c = normalized[i];
    if (c === "*") {
      let j = i;
      while (j < n && normalized[j] === "*") j++;
      if (j - i >= 2) {
        const atStart = i === 0 || normalized[i - 1] === "/";
        if (atStart && normalized[j] === "/") {
          re += "(?:.*/)?"; // `**/` : zéro ou plusieurs dossiers
          i = j + 1;
          continue;
        }
        if (i > 0 && normalized[i - 1] === "/" && j === n) {
          // `/**` final : le dossier lui-même et tout ce qui est dessous
          re = re.slice(0, -2) + "(?:/.*)?";
          i = j;
          continue;
        }
        re += ".*";
      } else {
        re += "[^/]*";
      }
      i = j;
    } else if (c === "?") {
      re += "[^/]";
      i++;
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
      i++;
    }
  }
  let compiled: RegExp | null;
  try {
    compiled = new RegExp(`^${re}${withChildren ? "(?:/.*)?" : ""}$`, "s");
  } catch {
    compiled = null;
  }
  regexCache.set(key, compiled);
  return compiled;
}

function matchesNormalized(normalizedPath: string, normalizedPattern: string): boolean {
  const re = compile(normalizedPattern);
  return re !== null && re.test(normalizedPath);
}

/**
 * Correspondance du chemin COMPLET avec un motif glob : `*` hors `/`, `**` avec `/`, `?` un caractère hors `/`.
 * `**` + `/` en tête ou au milieu = zéro ou plusieurs dossiers ; `/**` final = tout ce qui est dessous.
 * Insensible à la casse et aux accents ; chemin et motif sont normalisés de la même façon.
 */
export function matchesGlob(path: string, pattern: string): boolean {
  const p = normalizePath(path);
  const g = normalizePattern(pattern);
  if (p === null || g === null) return false;
  return matchesNormalized(p, g);
}

function splitRename(entry: string): string[] {
  const parts = entry.split(/\s(?:->|=>)\s/);
  return parts.length > 1 ? parts.map((x) => x.trim()) : [entry];
}

const INVALID_ENTRY = "[entrée invalide]";

/** Représentation sûre et bornée d'une entrée qui n'est pas un texte. Ne lève jamais. */
function safeRepresentation(value: unknown): string {
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value).slice(0, 200);
  }
  return INVALID_ENTRY;
}

/**
 * Chemins des fichiers d'une PR qui touchent un chemin protégé (ou qui ne peuvent pas être analysés).
 * Pour un renommage, l'ancien et le nouveau chemin sont évalués séparément. Un chemin est fautif si
 * non normalisable, ou s'il correspond (lui-même ou un de ses dossiers parents) à un motif intégré, ou
 * s'il n'est pas autorisé ET correspond à un motif de `patterns`. Il n'est autorisé que si, une fois normalisé,
 * il correspond à `allowed`, se termine par `.md` et ne correspond à aucun motif intégré.
 * Toute entrée qui n'est pas un texte (ou un objet avec un `path` texte) est une violation.
 * Rend les chemins d'origine, sans doublon, dans l'ordre.
 */
export function findProtectedPathViolations(
  files: readonly (string | ChangedFile)[],
  patterns: readonly string[],
  allowed: readonly string[] = ALWAYS_ALLOWED_PATHS,
): string[] {
  const protectedPatterns = (Array.isArray(patterns) ? patterns : [])
    .map(normalizePattern)
    .filter((x): x is string => x !== null);
  const allowedPatterns = (Array.isArray(allowed) ? allowed : [])
    .map(normalizePattern)
    .filter((x): x is string => x !== null);
  const builtinPatterns = BUILTIN_PROTECTED_PATTERNS.map(normalizePattern).filter((x): x is string => x !== null);
  const result: string[] = [];
  const seen = new Set<string>();

  // « le chemin ou l'un de ses dossiers parents correspond » équivaut à « le chemin correspond au motif suivi de (/...)? » :
  // une seule passe par motif au lieu d'une par dossier parent.
  const hits = (p: string, list: readonly string[]) => list.some((g) => compile(g, true)?.test(p) === true);

  const isViolation = (original: string): boolean => {
    const p = normalizePath(original);
    if (p === null) return true;
    if (hits(p, builtinPatterns)) return true;
    const permitted = p.endsWith(".md") && allowedPatterns.some((g) => matchesNormalized(p, g));
    if (permitted) return false;
    return hits(p, protectedPatterns);
  };

  const push = (original: string) => {
    if (seen.has(original)) return;
    seen.add(original);
    result.push(original);
  };

  const check = (original: string) => {
    if (seen.has(original)) return;
    if (isViolation(original)) push(original);
  };

  for (const entry of Array.isArray(files) ? files : []) {
    if (typeof entry === "string") {
      for (const part of splitRename(entry)) check(part);
    } else if (entry !== null && typeof entry === "object" && typeof (entry as ChangedFile).path === "string") {
      const { path, previousPath } = entry as ChangedFile;
      check(path);
      if (typeof previousPath === "string") check(previousPath);
      else if (previousPath !== null && previousPath !== undefined) push(safeRepresentation(previousPath));
    } else {
      push(safeRepresentation(entry));
    }
  }
  return result;
}
