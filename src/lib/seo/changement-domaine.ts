import type { PrismaClient } from "@/generated/prisma/client";
import { normalizeDomain, resolveSiteScope } from "@/lib/seo/sites-schemas";
import { findBlogProfile } from "@/lib/seo/superviseur/blog/site-profiles";

/**
 * Changement de domaine d'un site suivi (le site garde son identifiant, son historique et ses réglages).
 *
 * Pourquoi un script plutôt que l'écran « Paramètres » : la réception des formulaires refuse toute demande dès que le domaine de
 * la source (`SiteFormSource.domain`) diffère de celui du site (`src/lib/crm/site-forms.ts`), et aucun écran ne modifie le domaine
 * d'une source. Changer le seul domaine du site couperait donc la réception. Ici, tout est écrit dans UNE transaction.
 *
 * Ce qui change : le domaine et la valeur de portée du site, le domaine de sa source de formulaires, le domaine recopié sur ses
 * mots-clés, et les ADRESSES DE RÉGLAGE encore écrites sous l'ancien domaine (page cible des mots-clés, pages clés contrôlées
 * après une mise en ligne, pages surveillées, adresse inspectée par une collecte planifiée). L'HISTORIQUE n'est jamais réécrit : relevés, Search Console, audits, recommandations
 * gardent les adresses de leur époque.
 *
 * Ce qui ne change PAS ici : la propriété Search Console (elle se change ensuite, sans perdre l'historique importé, avec
 * scripts/seo/changer-propriete-search-console.ts), Bing, Umami,
 * et la table des hôtes des journaux de robots, qui vit sur le serveur des sites.
 */

export type PorteeDomaine = "DOMAIN" | "SUBDOMAIN";

export type ChangementDomaineDb = Pick<PrismaClient, "site" | "siteFormSource" | "seoKeyword" | "autopilotSitePolicy" | "seoAutopilot" | "seoPageWatch" | "seoCollectionSchedule" | "$transaction">;

export interface OptionsChangementDomaine {
  db: ChangementDomaineDb;
  siteId: string;
  /** Domaine que le site doit porter AVANT le changement : garde-fou contre une erreur de site. */
  ancien: string;
  nouveau: string;
  /** Portée à poser avec le nouveau domaine ; absente = la portée actuelle est gardée. */
  portee?: PorteeDomaine | null;
  /** Vrai : rien n'est écrit, le bilan décrit ce qui serait fait. */
  seche: boolean;
}

export interface OperationDomaine {
  cible: string;
  lignes: number;
  detail: string;
}

export interface BilanChangementDomaine {
  seche: boolean;
  /** Vrai seulement après une écriture réussie. */
  ecrit: boolean;
  site: { id: string; nom: string; domaineAvant: string; porteeAvant: string; domaineApres: string; porteeApres: string } | null;
  /** Raisons bloquantes : s'il y en a une, rien n'est écrit. */
  refus: string[];
  /** À lire avant d'exécuter ; non bloquant. */
  avertissements: string[];
  operations: OperationDomaine[];
}

const sansWww = (hote: string): string => hote.toLowerCase().replace(/^www\./, "");
const AVEC_PROTOCOLE = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Réécrit une adresse du site portée par l'ancien domaine (avec ou sans « www. », avec ou sans protocole) sous le nouveau domaine,
 * en HTTPS. Rend null quand il n'y a rien à changer : chemin seul (« /tarifs »), autre hôte, texte illisible.
 */
export function adresseSurNouveauDomaine(adresse: string, ancien: string, nouveau: string): string | null {
  const texte = adresse.trim();
  if (!texte || texte.startsWith("/")) return null;
  const avecProtocole = AVEC_PROTOCOLE.test(texte);
  let url: URL;
  try {
    url = new URL(avecProtocole ? texte : `https://${texte}`);
  } catch {
    return null;
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || sansWww(url.hostname) !== sansWww(ancien)) return null;
  url.protocol = "https:";
  url.hostname = nouveau;
  url.port = "";
  let sortie = url.toString();
  // « ancien.net » (sans chemin ni slash) ne doit pas devenir « nouveau.cloud/ ».
  if (url.pathname === "/" && !url.search && !url.hash && !texte.endsWith("/")) sortie = sortie.replace(/\/$/, "");
  return avecProtocole ? sortie : sortie.replace(/^https:\/\//, "");
}

/** Pages clés (JSON : tableau de chemins ou d'adresses) réécrites sous le nouveau domaine ; null si rien ne change ou si le JSON est illisible. */
export function pagesClesSurNouveauDomaine(json: string | null, ancien: string, nouveau: string): { json: string; reecrites: number } | null {
  if (!json) return null;
  let liste: unknown;
  try {
    liste = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(liste)) return null;
  let reecrites = 0;
  const sortie = liste.map((entree) => {
    if (typeof entree !== "string") return entree;
    const neuve = adresseSurNouveauDomaine(entree, ancien, nouveau);
    if (neuve === null) return entree;
    reecrites++;
    return neuve;
  });
  return reecrites > 0 ? { json: JSON.stringify(sortie), reecrites } : null;
}

/**
 * Réglage d'une collecte planifiée (JSON : objet) dont l'adresse (`url` : la page inspectée chaque semaine dans Search Console)
 * est réécrite sous le nouveau domaine ; null si rien ne change ou si le JSON est illisible. Les autres réglages sont gardés.
 * Laissée sous l'ancien domaine, cette adresse sort de la propriété Search Console du site et l'inspection échoue.
 */
export function reglageCollecteSurNouveauDomaine(json: string | null, ancien: string, nouveau: string): string | null {
  if (!json) return null;
  let reglage: unknown;
  try {
    reglage = JSON.parse(json);
  } catch {
    return null;
  }
  if (!reglage || typeof reglage !== "object" || Array.isArray(reglage)) return null;
  const url = (reglage as Record<string, unknown>).url;
  if (typeof url !== "string") return null;
  const neuve = adresseSurNouveauDomaine(url, ancien, nouveau);
  return neuve === null ? null : JSON.stringify({ ...reglage, url: neuve });
}

/** Hôte (sans « www. ») d'une propriété Search Console « préfixe d'URL » ou « sc-domain: » ; null si illisible. */
function hoteDePropriete(propriete: string): string | null {
  const texte = propriete.trim();
  if (texte.startsWith("sc-domain:")) return sansWww(texte.slice("sc-domain:".length).trim()) || null;
  try {
    return sansWww(new URL(texte).hostname) || null;
  } catch {
    return null;
  }
}

interface Plan {
  site: { id: string; domaine: string; portee: string; valeurPortee: string };
  cible: { domain: string; scope: PorteeDomaine; scopeValue: string };
  sourceFormulaireId: string | null;
  motsClesDomaine: string[];
  motsClesPage: { id: string; page: string }[];
  pagesCles: string | null;
  cleUmami: string | null;
  autopiloteAncien: boolean;
  pagesSurveillees: { id: string; url: string }[];
  pagesSurveilleesEnDouble: string[];
  collectesPlanifiees: { id: string; payload: string }[];
}

/**
 * Change le domaine d'un site et tout ce qui doit le suivre, dans une seule transaction. Idempotent : relancé sur un site déjà
 * passé au nouveau domaine, il ne fait que rattraper ce qui serait resté à l'ancien (par exemple une source de formulaires).
 */
export async function changerDomaineSite(opts: OptionsChangementDomaine): Promise<BilanChangementDomaine> {
  const { db, siteId, seche } = opts;
  const bilan: BilanChangementDomaine = { seche, ecrit: false, site: null, refus: [], avertissements: [], operations: [] };
  const ancien = normalizeDomain(opts.ancien);
  const nouveau = normalizeDomain(opts.nouveau);
  if (!ancien) bilan.refus.push(`L'ancien domaine « ${opts.ancien} » est invalide.`);
  if (!nouveau) bilan.refus.push(`Le nouveau domaine « ${opts.nouveau} » est invalide.`);
  if (ancien && nouveau && ancien === nouveau) bilan.refus.push("L'ancien et le nouveau domaine sont identiques.");
  if (!ancien || !nouveau || bilan.refus.length > 0) return bilan;

  const site = await db.site.findUnique({
    where: { id: siteId },
    select: { id: true, name: true, domain: true, scope: true, scopeValue: true, gscProperty: true, umamiWebsiteId: true, archivedAt: true },
  });
  if (!site) {
    bilan.refus.push(`Aucun site n'a l'identifiant « ${siteId} ».`);
    return bilan;
  }
  if (site.archivedAt) bilan.refus.push(`Le site « ${site.name} » est archivé : son domaine ne se change pas.`);
  const dejaPasse = site.domain === nouveau;
  if (site.domain !== ancien && !dejaPasse)
    bilan.refus.push(`Le site « ${site.name} » porte le domaine ${site.domain}, pas ${ancien} : vérifiez l'identifiant du site.`);
  if (site.scope !== "DOMAIN" && site.scope !== "SUBDOMAIN")
    bilan.refus.push(`Le site « ${site.name} » suit un sous-dossier ou une adresse précise : changez sa portée et son domaine dans ses paramètres.`);

  const portee: PorteeDomaine = opts.portee ?? (site.scope === "SUBDOMAIN" ? "SUBDOMAIN" : "DOMAIN");
  const cible = resolveSiteScope({ domain: nouveau, scope: portee, scopeValue: "" });
  bilan.site = { id: site.id, nom: site.name, domaineAvant: site.domain, porteeAvant: site.scope, domaineApres: cible.domain, porteeApres: cible.scope };

  // Le blog automatique retrouve son dépôt par le domaine : si le nouveau domaine n'est pas connu du profil, le blog s'arrête.
  const profilAvant = findBlogProfile(ancien);
  const profilApres = findBlogProfile(nouveau);
  if (profilAvant && profilApres?.id !== profilAvant.id)
    bilan.refus.push(
      `Le profil de blog « ${profilAvant.name} » ne connaît pas ${nouveau} : mettez d'abord en ligne une version du tableau de bord qui le connaît, sinon le blog automatique de ce site s'arrête.`,
    );

  const homonyme = await db.site.findFirst({ where: { domain: nouveau, id: { not: site.id }, archivedAt: null }, select: { id: true, name: true } });
  if (homonyme) bilan.refus.push(`Un autre site actif porte déjà ${nouveau} : « ${homonyme.name} » (${homonyme.id}).`);

  const source = await db.siteFormSource.findUnique({ where: { siteId: site.id }, select: { id: true, domain: true, enabled: true } });
  if (source && source.domain !== ancien && source.domain !== nouveau)
    bilan.refus.push(`La source de formulaires ${source.id} porte un troisième domaine (${source.domain}) : à examiner avant tout changement.`);

  const cles = [...new Set([site.id, site.umamiWebsiteId].filter((x): x is string => !!x))];
  const motsCles = await db.seoKeyword.findMany({ where: { OR: [{ seoSiteId: site.id }, { siteId: { in: cles } }] }, select: { id: true, siteDomain: true, page: true } });
  const politique = await db.autopilotSitePolicy.findUnique({ where: { siteId: site.id }, select: { keyPages: true } });
  const pagesCles = pagesClesSurNouveauDomaine(politique?.keyPages ?? null, ancien, nouveau);
  const autopilote = site.umamiWebsiteId ? await db.seoAutopilot.findUnique({ where: { siteId: site.umamiWebsiteId }, select: { siteDomain: true } }) : null;
  const surveillees = await db.seoPageWatch.findMany({ where: { siteId: site.id }, select: { id: true, url: true } });
  const urlsSurveillees = new Set(surveillees.map((p) => p.url));
  const planifiees = await db.seoCollectionSchedule.findMany({ where: { siteId: site.id }, select: { id: true, payload: true } });

  const plan: Plan = {
    site: { id: site.id, domaine: site.domain, portee: site.scope, valeurPortee: site.scopeValue },
    cible: { domain: cible.domain, scope: portee, scopeValue: cible.scopeValue },
    sourceFormulaireId: source && source.domain !== nouveau ? source.id : null,
    motsClesDomaine: motsCles.filter((m) => m.siteDomain === ancien).map((m) => m.id),
    motsClesPage: [],
    pagesCles: pagesCles?.json ?? null,
    cleUmami: site.umamiWebsiteId,
    autopiloteAncien: autopilote?.siteDomain === ancien,
    pagesSurveillees: [],
    pagesSurveilleesEnDouble: [],
    collectesPlanifiees: [],
  };
  for (const c of planifiees) {
    const payload = reglageCollecteSurNouveauDomaine(c.payload, ancien, nouveau);
    if (payload !== null) plan.collectesPlanifiees.push({ id: c.id, payload });
  }
  for (const m of motsCles) {
    const page = m.page ? adresseSurNouveauDomaine(m.page, ancien, nouveau) : null;
    if (page !== null) plan.motsClesPage.push({ id: m.id, page });
  }
  for (const p of surveillees) {
    const url = adresseSurNouveauDomaine(p.url, ancien, nouveau);
    if (url === null) continue;
    // La même page est déjà surveillée sous le nouveau domaine : la ligne de l'ancien domaine fait double emploi.
    if (urlsSurveillees.has(url)) plan.pagesSurveilleesEnDouble.push(p.id);
    else {
      plan.pagesSurveillees.push({ id: p.id, url });
      urlsSurveillees.add(url);
    }
  }

  const changeSite = plan.site.domaine !== plan.cible.domain || plan.site.portee !== plan.cible.scope || plan.site.valeurPortee !== plan.cible.scopeValue;
  const ajouter = (cibleOp: string, lignes: number, detail: string) => {
    if (lignes > 0) bilan.operations.push({ cible: cibleOp, lignes, detail });
  };
  ajouter("Site", changeSite ? 1 : 0, `domaine ${plan.site.domaine} -> ${plan.cible.domain}, portée ${plan.site.portee} -> ${plan.cible.scope}`);
  ajouter("Source de formulaires", plan.sourceFormulaireId ? 1 : 0, `domaine ${source?.domain ?? ""} -> ${nouveau} (même transaction que le site : la réception ne s'interrompt pas)`);
  ajouter("Mots-clés", plan.motsClesDomaine.length, `domaine recopié ${ancien} -> ${nouveau}`);
  ajouter("Mots-clés, page cible", plan.motsClesPage.length, "adresse de la page cible réécrite sous le nouveau domaine");
  ajouter("Pages clés de l'autopilote", pagesCles?.reecrites ?? 0, "adresses contrôlées après chaque mise en ligne réécrites sous le nouveau domaine");
  ajouter("Ancien pilote automatique", plan.autopiloteAncien ? 1 : 0, `domaine recopié ${ancien} -> ${nouveau}`);
  ajouter("Pages surveillées", plan.pagesSurveillees.length, "adresse réécrite sous le nouveau domaine (suivi conservé)");
  ajouter("Pages surveillées en double", plan.pagesSurveilleesEnDouble.length, "ligne de l'ancien domaine retirée : la même page est déjà surveillée sous le nouveau");
  ajouter("Collectes planifiées", plan.collectesPlanifiees.length, "adresse inspectée chaque semaine dans Search Console réécrite sous le nouveau domaine");

  if (site.scope === "SUBDOMAIN" && !opts.portee)
    bilan.avertissements.push(
      "La portée actuelle est « sous-domaine » et sera gardée. Si le nouveau domaine est un domaine entier, ajoutez --portee=DOMAIN : les positions relevées sous l'ancienne adresse resteront alors reconnues comme celles du site.",
    );
  if (source && !source.enabled) bilan.avertissements.push(`La source de formulaires ${source.id} est en pause : elle le reste.`);
  if (site.gscProperty) {
    const hote = hoteDePropriete(site.gscProperty);
    if (hote !== nouveau)
      bilan.avertissements.push(
        `Search Console : la propriété reste « ${site.gscProperty} » (ancienne adresse). Les imports continuent depuis elle, mais les inspections automatiques d'indexation s'arrêtent et le nouveau domaine n'est pas importé tant que le site ne porte pas sa propriété. Pour la changer en gardant l'historique importé : scripts/seo/changer-propriete-search-console.ts. La changer dans les paramètres du site efface cet historique.`,
      );
  }
  if (bilan.operations.length === 0 && bilan.refus.length === 0) bilan.avertissements.push("Rien à changer : le site et ce qui en dépend portent déjà le nouveau domaine.");

  if (bilan.refus.length > 0 || seche || bilan.operations.length === 0) return bilan;

  await db.$transaction(async (tx) => {
    // Le site a pu changer entre la lecture et l'écriture : on n'écrit que s'il est resté tel qu'on l'a lu.
    const relu = await tx.site.findUnique({ where: { id: plan.site.id }, select: { domain: true, scope: true, scopeValue: true, archivedAt: true } });
    if (!relu || relu.archivedAt || relu.domain !== plan.site.domaine || relu.scope !== plan.site.portee || relu.scopeValue !== plan.site.valeurPortee)
      throw new Error("Le site a changé pendant l'opération : rien n'a été écrit, relancez la simulation.");
    if (changeSite) await tx.site.update({ where: { id: plan.site.id }, data: { domain: plan.cible.domain, scope: plan.cible.scope, scopeValue: plan.cible.scopeValue } });
    if (plan.sourceFormulaireId) await tx.siteFormSource.update({ where: { id: plan.sourceFormulaireId }, data: { domain: nouveau } });
    if (plan.motsClesDomaine.length > 0) await tx.seoKeyword.updateMany({ where: { id: { in: plan.motsClesDomaine } }, data: { siteDomain: nouveau } });
    for (const m of plan.motsClesPage) await tx.seoKeyword.update({ where: { id: m.id }, data: { page: m.page } });
    if (plan.pagesCles !== null) await tx.autopilotSitePolicy.update({ where: { siteId: plan.site.id }, data: { keyPages: plan.pagesCles } });
    if (plan.autopiloteAncien && plan.cleUmami) await tx.seoAutopilot.update({ where: { siteId: plan.cleUmami }, data: { siteDomain: nouveau } });
    if (plan.pagesSurveilleesEnDouble.length > 0) await tx.seoPageWatch.deleteMany({ where: { id: { in: plan.pagesSurveilleesEnDouble } } });
    for (const p of plan.pagesSurveillees) await tx.seoPageWatch.update({ where: { id: p.id }, data: { url: p.url } });
    for (const c of plan.collectesPlanifiees) await tx.seoCollectionSchedule.update({ where: { id: c.id }, data: { payload: c.payload } });
  });
  bilan.ecrit = true;
  return bilan;
}
