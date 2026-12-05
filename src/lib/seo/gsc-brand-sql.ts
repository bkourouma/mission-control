import { Prisma } from "@/generated/prisma/client";
import { BRAND_FOLD_MAP, BRAND_FOLD_STRIPPED, BRAND_TERM_MIN_CHARS, foldBrandText, type BrandFilter } from "./gsc-brand";

const sqlLiteral = (s: string): string => `'${s.replace(/'/g, "''")}'`;

/** Plage de dates (AAAA-MM-JJ, bornes incluses). */
export interface BrandRange {
  from: string;
  to: string;
}

const CHUNK = 24;

/**
 * Expression de pliage SQL, CONSTRUITE depuis la définition unique de `gsc-brand.ts` (`BRAND_FOLD_MAP`, `BRAND_FOLD_STRIPPED`,
 * minuscules ASCII par `lower()`), donc identique à `foldBrandText`. Constante, sans valeur saisie.
 * Coût : plusieurs centaines de REPLACE seraient trop chers (60 000 requêtes distinctes : plusieurs secondes). Les REPLACE sont donc
 * rangés en étapes (une étape = au plus 24 remplacements) et chaque étape n'est appliquée que si la valeur contient un de ses
 * caractères (`GLOB` sur une classe de caractères) : une requête ASCII ne paie que les quelques REPLACE ASCII, une requête avec un « é »
 * une ou deux étapes. Même résultat que la chaîne complète : les remplacements sont indépendants (sorties ASCII, aucune ne recrée un
 * caractère remplaçable).
 */
function buildFoldStages(): { sql: string; last: string } {
  const sq = (s: string) => sqlLiteral(s);
  const chain = (start: string, pairs: ReadonlyArray<readonly [string, string]>) => pairs.reduce((e, [f, t]) => `REPLACE(${e}, ${sq(f)}, ${sq(t)})`, start);
  const asciiStrips = BRAND_FOLD_STRIPPED.filter((c) => c >= " " && c <= "~");
  const combining = BRAND_FOLD_STRIPPED.filter((c) => c >= "\u0300" && c <= "\u036f");
  const otherStrips = BRAND_FOLD_STRIPPED.filter((c) => !asciiStrips.includes(c) && !combining.includes(c));
  const stages: Array<{ cls: string; pairs: Array<readonly [string, string]> }> = [];
  for (let i = 0; i < BRAND_FOLD_MAP.length; i += CHUNK) {
    const pairs = BRAND_FOLD_MAP.slice(i, i + CHUNK);
    stages.push({ cls: pairs.map(([f]) => f).join(""), pairs });
  }
  stages.push({ cls: "\u0300-\u036f", pairs: combining.map((c) => [c, ""] as const) });
  stages.push({ cls: otherStrips.join(""), pairs: otherStrips.map((c) => [c, ""] as const) });
  const asciiFold = chain("lower(q)", asciiStrips.map((c) => [c, ""] as const));
  // sa : requêtes ASCII imprimables (la grande majorité), pliées d'un coup. s0 : les autres, pliées en étapes gatées.
  const base = [
    `sa(q, f) AS MATERIALIZED (SELECT q, ${asciiFold} FROM d WHERE q IS NOT NULL AND NOT q GLOB '*[^ -~]*')`,
    `s0(q, f) AS MATERIALIZED (SELECT q, ${asciiFold} FROM d WHERE q IS NOT NULL AND q GLOB '*[^ -~]*')`,
  ];
  const rest = stages.map(
    ({ cls, pairs }, i) => `s${i + 1}(q, f) AS MATERIALIZED (SELECT q, CASE WHEN f GLOB '*[${cls.replace(/'/g, "''")}]*' THEN ${chain("f", pairs)} ELSE f END FROM s${i})`,
  );
  return { sql: [...base, ...rest].join(", "), last: `s${rest.length}` };
}

const FOLD = buildFoldStages();

/**
 * Condition « la requête est de marque » (mode brand) ou son contraire, paramétrée, équivalente à isBrandQuery.
 *
 * COÛT : le pli (des centaines de REPLACE) n'est calculé qu'UNE fois par requête DISTINCTE du site, dans une sous-requête
 * non corrélée évaluée une seule fois par SQLite (`"query" IN (SELECT ...)`), jamais par ligne ni par terme. Les requêtes
 * distinctes viennent de GscQueryDay si le site a des agrégats, sinon de GscRow (repli, comme les lectures).
 * `range` (facultatif) borne les requêtes distinctes à celles vues sur ces dates (au moins celles de la lecture : un sur-ensemble ne change
 * pas le classement) : sur un long historique, seule une fraction des requêtes est pliée.
 * `column` doit désigner la colonne « query » d'une table portant `siteId` = celui passé ici.
 */
export function brandSqlCondition(column: Prisma.Sql, terms: readonly string[], mode: "brand" | "nonbrand", siteId: string, range?: BrandRange): Prisma.Sql {
  const folded = [...new Set(terms.map(foldBrandText).filter((f) => f.length >= BRAND_TERM_MIN_CHARS))];
  if (folded.length === 0) return mode === "brand" ? Prisma.sql`1 = 0` : Prisma.sql`1 = 1`;
  const matches = Prisma.join(
    folded.map((f) => Prisma.sql`instr(f, ${f}) > 0`),
    " OR ",
  );
  const dates = range ? Prisma.sql` AND "date" >= ${range.from} AND "date" <= ${range.to}` : Prisma.empty;
  const op = mode === "brand" ? Prisma.raw("IN") : Prisma.raw("NOT IN");
  return Prisma.sql`${column} ${op} (
    WITH d1(q) AS MATERIALIZED (SELECT DISTINCT "query" FROM "GscQueryDay" WHERE "siteId" = ${siteId}${dates}),
    d2(q) AS MATERIALIZED (SELECT DISTINCT "query" FROM "GscRow" WHERE "siteId" = (SELECT ${siteId} WHERE NOT EXISTS (SELECT 1 FROM d1))${dates}),
    d(q) AS MATERIALIZED (SELECT q FROM d1 UNION ALL SELECT q FROM d2),
    ${Prisma.raw(FOLD.sql)}
    SELECT q FROM sa WHERE ${matches}
    UNION ALL
    SELECT q FROM ${Prisma.raw(FOLD.last)} WHERE ${matches}
  )`;
}

export function brandFilterSql(column: Prisma.Sql, filter: BrandFilter | null | undefined, siteId: string, range?: BrandRange): Prisma.Sql | null {
  if (!filter || filter.mode === "all") return null;
  return brandSqlCondition(column, filter.terms, filter.mode, siteId, range);
}
