import type { PrismaClient } from "@/generated/prisma/client";
import { formerSource, pagePrefixOfProperty } from "@/lib/seo/gsc-former-property";
import { isIsoDate, shiftDays, todayIso } from "@/lib/seo/period";
import { isRunAlive } from "@/lib/seo/sync-liveness";

/**
 * Passe un site qui a changé de domaine à la propriété Search Console de son nouveau domaine, SANS effacer l'historique importé.
 *
 * L'écran « Paramètres » efface tout quand la propriété change : c'est le bon réflexe quand on corrige une propriété erronée,
 * pas quand le site déménage. Ici :
 *  - `Site.gscProperty` reçoit la nouvelle propriété et `Site.gscFormerProperty` l'ancienne, que l'import continue de lire en
 *    complément (voir gsc-former-property.ts) : pendant que Google passe d'une adresse à l'autre, les chiffres restent complets ;
 *  - les pages déjà importées sont ramenées sous la nouvelle adresse (seul le début de l'adresse change, aucun chiffre), pour
 *    qu'une même page garde une seule histoire avant et après le changement ;
 *  - le journal des collectes est gardé : l'import reprend là où il en était, sans repartir de seize mois en arrière ;
 *  - avec `depuis` (le jour où le nouveau domaine a été mis en ligne), la collecte suivante relit les deux propriétés à partir
 *    de ce jour (`Site.gscCatchupFrom`) : rien ne manque, même si le changement est fait plusieurs jours après.
 *
 * Rien n'est écrit tant que `seche` est vrai. Relancé, il ne refait rien, ou termine ce qui est resté en chemin : la réécriture
 * des pages, ou le recalcul des agrégats s'ils portent encore l'ancienne adresse.
 * Le domaine du site doit déjà être le nouveau (scripts/seo/changer-domaine-site.ts).
 */

export type ChangementProprieteDb = Pick<PrismaClient, "site" | "seoSyncRun">;

export interface ChangementProprieteDeps {
  db: ChangementProprieteDb;
  /** Propriétés que le compte de service peut lire (adresse exacte de chacune) ; null si Search Console n'est pas configuré. */
  proprietesLisibles: () => Promise<string[] | null>;
  /** Nombre de lignes détaillées du site dont la page commence par ce préfixe. */
  compterPages: (siteId: string, prefixe: string) => Promise<number>;
  /** Nombre de lignes de l'agrégat par page du site dont la page commence par ce préfixe. */
  compterPagesAgregees: (siteId: string, prefixe: string) => Promise<number>;
  /** Ramène les pages du site d'un préfixe à l'autre ; rend le nombre de lignes réécrites. */
  reecrirePages: (siteId: string, ancienPrefixe: string, nouveauPrefixe: string) => Promise<number>;
  /** Recalcule les agrégats du site depuis ses lignes détaillées. */
  reconstruireAgregats: (siteId: string) => Promise<void>;
  maintenant?: () => Date;
}

export interface OperationPropriete {
  cible: string;
  lignes: number;
  detail: string;
}

export interface BilanChangementPropriete {
  seche: boolean;
  ecrit: boolean;
  site: { id: string; nom: string; domaine: string; proprieteAvant: string | null; ancienneAvant: string | null; relectureAvant: string | null } | null;
  refus: string[];
  avertissements: string[];
  operations: OperationPropriete[];
}

const sansWww = (hote: string): string => hote.trim().toLowerCase().replace(/^www\./, "");

/** Hôte (sans « www. ») d'une propriété « préfixe d'URL » ou « sc-domain: » ; null si illisible. */
export function hoteDeProprieteGsc(propriete: string): string | null {
  const texte = propriete.trim();
  if (texte.startsWith("sc-domain:")) return sansWww(texte.slice("sc-domain:".length)) || null;
  const prefixe = pagePrefixOfProperty(texte);
  return prefixe ? sansWww(new URL(prefixe).hostname) : null;
}

/** La propriété couvre-t-elle le domaine du site ? Préfixe d'URL : même hôte. « sc-domain: » : le domaine ou un domaine parent. */
function couvreLeDomaine(propriete: string, domaine: string): boolean {
  const hote = hoteDeProprieteGsc(propriete);
  if (!hote) return false;
  if (propriete.trim().startsWith("sc-domain:")) return domaine === hote || domaine.endsWith(`.${hote}`);
  return domaine === hote;
}

export async function changerProprieteSearchConsole(opts: {
  deps: ChangementProprieteDeps;
  siteId: string;
  /** Propriété actuelle du site (celle de l'ancien domaine), telle qu'elle est écrite dans Search Console. */
  ancienne: string;
  /** Propriété du nouveau domaine, telle qu'elle est écrite dans Search Console. */
  nouvelle: string;
  /** Premier jour (AAAA-MM-JJ) à relire dans les deux propriétés à la prochaine collecte : le jour de mise en ligne du nouveau domaine. */
  depuis?: string | null;
  seche: boolean;
}): Promise<BilanChangementPropriete> {
  const { deps, siteId, seche } = opts;
  const { db } = deps;
  const ancienne = opts.ancienne.trim();
  const nouvelle = opts.nouvelle.trim();
  const depuis = opts.depuis?.trim() || null;
  const maintenant = (deps.maintenant ?? (() => new Date()))();
  const bilan: BilanChangementPropriete = { seche, ecrit: false, site: null, refus: [], avertissements: [], operations: [] };

  const site = await db.site.findUnique({ where: { id: siteId }, select: { id: true, name: true, domain: true, gscProperty: true, gscFormerProperty: true, gscCatchupFrom: true, archivedAt: true } });
  if (!site) {
    bilan.refus.push(`Aucun site ne porte l'identifiant « ${siteId} ».`);
    return bilan;
  }
  const actuelle = site.gscProperty?.trim() || null;
  const ancienneActuelle = site.gscFormerProperty?.trim() || null;
  bilan.site = { id: site.id, nom: site.name, domaine: site.domain, proprieteAvant: actuelle, ancienneAvant: ancienneActuelle, relectureAvant: site.gscCatchupFrom ?? null };
  if (site.archivedAt) bilan.refus.push("Le site est archivé : il n'est plus importé.");

  const aujourdhui = todayIso(maintenant);
  if (depuis && !isIsoDate(depuis)) bilan.refus.push(`--depuis attend une date AAAA-MM-JJ, pas « ${depuis} ».`);
  else if (depuis && depuis > aujourdhui) bilan.refus.push(`--depuis est dans le futur (${depuis}).`);

  const domaine = sansWww(site.domain);
  if (!hoteDeProprieteGsc(nouvelle)) bilan.refus.push(`« ${nouvelle} » n'est pas une propriété Search Console (attendu : « https://exemple.com/ » ou « sc-domain:exemple.com »).`);
  else if (!couvreLeDomaine(nouvelle, domaine))
    bilan.refus.push(`La propriété « ${nouvelle} » n'est pas celle du domaine du site (${site.domain}). Changez d'abord le domaine du site avec scripts/seo/changer-domaine-site.ts.`);
  if (!pagePrefixOfProperty(ancienne))
    bilan.refus.push(
      `L'ancienne propriété doit être un préfixe d'URL (« https://ancien.exemple/ »), pas « ${ancienne} » : une propriété « sc-domain: » mêle plusieurs adresses et ses pages ne peuvent pas être ramenées sous le nouveau domaine. Dans ce cas, changez la propriété dans les paramètres du site : l'historique repart de zéro.`,
    );
  // Ce que l'import lira : sans ancienne source utilisable (même hôte des deux côtés), les chiffres seraient comptés deux fois.
  const source = formerSource({ domain: site.domain, gscProperty: nouvelle, gscFormerProperty: ancienne });
  if (bilan.refus.length === 0 && !source)
    bilan.refus.push("Les deux propriétés portent le même hôte : ce n'est pas un changement de domaine. Changez la propriété dans les paramètres du site.");

  const dejaFait = actuelle === nouvelle && ancienneActuelle === ancienne;
  if (!dejaFait && actuelle !== ancienne)
    bilan.refus.push(`La propriété actuelle du site est « ${actuelle ?? "aucune"} », pas « ${ancienne} » : vérifiez --de.`);
  if (!dejaFait && ancienneActuelle && ancienneActuelle !== ancienne)
    bilan.refus.push(`Le site lit déjà une ancienne propriété en complément (« ${ancienneActuelle} ») : une seule est prise en charge.`);
  if (bilan.refus.length > 0 || !source) return bilan;

  if ((await db.seoSyncRun.count({ where: { siteId, source: "GSC", attempts: 0 } })) > 0)
    bilan.refus.push("Les données Search Console de ce site sont en cours d'effacement (propriété changée dans les paramètres) : il n'y a plus d'historique à garder.");
  const enCours = await db.seoSyncRun.findMany({
    where: { siteId, source: "GSC", attempts: { gt: 0 }, status: { in: ["RUNNING", "RETRYING"] } },
    select: { startedAt: true, heartbeatAt: true },
  });
  if (enCours.some((r) => isRunAlive(r, maintenant))) bilan.refus.push("Une collecte Search Console de ce site est en cours : relancez dans quelques minutes.");

  let lisibles: string[] | null;
  try {
    lisibles = await deps.proprietesLisibles();
  } catch (e) {
    bilan.refus.push(`La liste des propriétés Search Console n'a pas pu être lue : ${e instanceof Error ? e.message : "erreur inconnue"}`);
    return bilan;
  }
  if (lisibles === null) bilan.refus.push("Search Console n'est pas configuré sur ce serveur (GSC_CREDENTIALS) : l'accès à la nouvelle propriété ne peut pas être contrôlé.");
  else {
    if (!lisibles.includes(nouvelle))
      bilan.refus.push(
        `Le compte de service ne peut pas lire « ${nouvelle} ». Dans Search Console, ouvrez cette propriété, puis Paramètres, Utilisateurs et autorisations, et ajoutez-le (accès « Restreint » suffit). Vérifiez aussi l'écriture exacte de la propriété.`,
      );
    if (!lisibles.includes(ancienne))
      bilan.avertissements.push(`Le compte de service ne peut plus lire l'ancienne propriété « ${ancienne} » : l'import continuera sans elle, et les clics qui arrivent encore par l'ancienne adresse ne seront pas comptés.`);
  }
  if (bilan.refus.length > 0) return bilan;

  const aReecrire = await deps.compterPages(siteId, source.oldPrefix);
  // Agrégats encore sous l'ancienne adresse alors que les lignes n'y sont plus : un passage précédent s'est arrêté avant leur recalcul.
  const agregatsEnRetard = aReecrire === 0 ? await deps.compterPagesAgregees(siteId, source.oldPrefix) : 0;
  // Relecture : redemandée seulement si elle n'attend pas déjà pour ce même jour.
  const relecture = depuis && site.gscCatchupFrom !== depuis ? depuis : null;
  if (!dejaFait) bilan.operations.push({ cible: "Site", lignes: 1, detail: `propriété Search Console ${ancienne} -> ${nouvelle} ; l'ancienne reste lue en complément` });
  if (relecture) bilan.operations.push({ cible: "Relecture", lignes: 1, detail: `la prochaine collecte relit les deux propriétés depuis le ${relecture}` });
  if (aReecrire > 0) {
    bilan.operations.push({ cible: "Lignes Search Console", lignes: aReecrire, detail: `page ramenée de ${source.oldPrefix} à ${source.newPrefix} (aucun chiffre ne change)` });
    bilan.operations.push({ cible: "Agrégats Search Console", lignes: 1, detail: "recalculés depuis les lignes du site" });
  } else if (agregatsEnRetard > 0)
    bilan.operations.push({ cible: "Agrégats Search Console", lignes: agregatsEnRetard, detail: `encore sous ${source.oldPrefix} : recalculés depuis les lignes du site` });
  if (bilan.operations.length === 0) {
    bilan.avertissements.push("Rien à changer : le site porte déjà la nouvelle propriété et ses pages sont sous la nouvelle adresse.");
    return bilan;
  }
  if (!dejaFait) bilan.avertissements.push("L'historique importé est gardé : aucune ligne n'est effacée, aucun chiffre ne change.");
  if (!dejaFait && nouvelle.startsWith("sc-domain:"))
    bilan.avertissements.push(
      `Les pages de l'ancienne propriété sont ramenées sous ${source.newPrefix}. Si le site est servi sous « www. », utilisez plutôt la propriété « https://www.${domaine}/ » : sinon une même page aurait deux adresses, donc deux histoires.`,
    );
  if (relecture && relecture < shiftDays(aujourdhui, -30))
    bilan.avertissements.push(`Le ${relecture} remonte à plus de trente jours : la relecture couvre les trente derniers jours disponibles seulement.`);
  if (!dejaFait && !depuis)
    bilan.avertissements.push(
      "Sans --depuis, la prochaine collecte relit les quatre derniers jours disponibles dans les deux propriétés. Si le nouveau domaine est en ligne depuis plus longtemps, ajoutez --depuis=<jour de mise en ligne, AAAA-MM-JJ> pour que ses premiers jours soient relus aussi.",
    );
  if (seche) return bilan;

  if (!dejaFait || relecture) {
    // Écrit seulement si la propriété est encore celle qui vient d'être lue : un changement fait entre-temps par l'écran l'emporte.
    const { count } = await db.site.updateMany({
      where: { id: siteId, gscProperty: site.gscProperty },
      data: { ...(dejaFait ? {} : { gscProperty: nouvelle, gscFormerProperty: ancienne }), ...(relecture ? { gscCatchupFrom: relecture } : {}) },
    });
    if (count !== 1) {
      bilan.refus.push("La propriété du site a changé pendant l'opération : rien n'a été écrit. Relancez la simulation.");
      bilan.operations = [];
      return bilan;
    }
  }
  if (aReecrire > 0) {
    const reecrites = await deps.reecrirePages(siteId, source.oldPrefix, source.newPrefix);
    const ligne = bilan.operations.find((o) => o.cible === "Lignes Search Console");
    if (ligne) ligne.lignes = reecrites;
  }
  if (aReecrire > 0 || agregatsEnRetard > 0) await deps.reconstruireAgregats(siteId);
  bilan.ecrit = true;
  return bilan;
}

// ── Accès réels à la base (SQL brut : préfixe exact, parcours d'index) ───────────────────────────

type BaseBrute = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;

/** Borne haute, exclue, des textes qui commencent par ce préfixe : son dernier caractère avancé d'un cran (« / » devient « 0 »). */
const finDePrefixe = (prefixe: string): string => prefixe.slice(0, -1) + String.fromCharCode(prefixe.charCodeAt(prefixe.length - 1) + 1);

/** Lignes détaillées du site dont la page commence exactement par ce préfixe (index site, page, jour). */
export async function compterPagesSousPrefixe(db: BaseBrute, siteId: string, prefixe: string): Promise<number> {
  const lignes = await db.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM "GscRow" WHERE "siteId" = ${siteId} AND "page" >= ${prefixe} AND "page" < ${finDePrefixe(prefixe)}`;
  return Number(lignes[0]?.n ?? 0);
}

/** Lignes de l'agrégat par page du site dont la page commence exactement par ce préfixe. */
export async function compterPagesAgregeesSousPrefixe(db: BaseBrute, siteId: string, prefixe: string): Promise<number> {
  const lignes = await db.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM "GscPageDay" WHERE "siteId" = ${siteId} AND "page" >= ${prefixe} AND "page" < ${finDePrefixe(prefixe)}`;
  return Number(lignes[0]?.n ?? 0);
}

/**
 * Ramène les pages du site d'un préfixe à l'autre, un jour à la fois (chaque jour est une écriture courte et indivisible).
 * Interrompue, elle reprend où elle s'était arrêtée : seules les lignes encore sous l'ancien préfixe sont touchées.
 */
export async function reecrirePagesSousPrefixe(db: BaseBrute, siteId: string, ancienPrefixe: string, nouveauPrefixe: string): Promise<number> {
  const fin = finDePrefixe(ancienPrefixe);
  const jours = await db.$queryRaw<{ date: string }[]>`SELECT DISTINCT "date" FROM "GscRow" WHERE "siteId" = ${siteId} AND "page" >= ${ancienPrefixe} AND "page" < ${fin} ORDER BY "date"`;
  let total = 0;
  for (const { date } of jours) {
    try {
      total += await db.$executeRaw`UPDATE "GscRow" SET "page" = ${nouveauPrefixe} || substr("page", ${ancienPrefixe.length + 1}) WHERE "siteId" = ${siteId} AND "date" = ${date} AND "page" >= ${ancienPrefixe} AND "page" < ${fin}`;
    } catch (e) {
      throw new Error(`Réécriture des pages interrompue au jour ${date} (${total} ligne(s) déjà réécrite(s)) : relancez le script pour la terminer. Cause : ${e instanceof Error ? e.message : "inconnue"}`);
    }
  }
  return total;
}
