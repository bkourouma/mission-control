/**
 * Reconstitution des annotations « Mise en ligne » des PR DÉJÀ fusionnées (avant la mise en place de l'annotation automatique).
 *
 * Pour chaque site non archivé relié à un dépôt : liste les PR fusionnées depuis `depuis` (branche de base = branche par défaut du dépôt
 * si elle est connue), saute celles qui ont déjà leur annotation (`ref`), lit les fichiers des autres, écarte celles qui ne changent aucune
 * page (`raisonSansEffet` : dépendances, documentation du dépôt, intégration continue, tests), puis écrit l'annotation (origine
 * « RECONSTITUTION »). Idempotente : relancée, elle ne crée plus rien. En `seche`, n'écrit RIEN mais applique la même règle (elle lit donc
 * la liste des fichiers) : `aCreer` et `ecartees` annoncent exactement ce que l'exécution fera. Une erreur sur un site ou une PR n'arrête
 * pas les autres, sauf GitHub injoignable, qui arrête le site en cours ; le jeton GitHub absent est une erreur claire du bilan, jamais une
 * exception. Lecture GitHub seule (jeton `GITHUB_TOKEN`, jamais le jeton de fusion).
 */
import { prisma } from "@/lib/db";
import { findSiteRepo } from "../autopilote/depot-site";
import { GithubIndisponible } from "../superviseur/github";
import { maskSecrets } from "../superviseur/masque";
import { creerPortLecturePr, type PortLecturePr } from "../superviseur/pr-lecture";
import { annoterPrFusionnee, raisonSansEffet, refAnnotationPr, type RaisonSansEffet } from "./deploiement-pr";

export interface OptionsReconstitution {
  /** Un seul site, ou tous les sites non archivés si absent. */
  siteId?: string | null;
  depuis: Date;
  /** Nombre maximal de PR examinées par site. */
  maxParSite: number;
  /** Vrai : aucune écriture (la liste des fichiers des PR reste lue, pour appliquer la même règle qu'en exécution). */
  seche: boolean;
  port?: PortLecturePr;
  now?: Date;
}

export interface AnnotationAVenir {
  siteId: string;
  depot: string;
  numero: number;
  /** Jour UTC de fusion (AAAA-MM-JJ). */
  date: string;
  titre: string;
}

export interface AnnotationEcartee extends AnnotationAVenir {
  raison: RaisonSansEffet;
}

export interface BilanReconstitution {
  sites: number;
  examinees: number;
  creees: number;
  dejaPresentes: number;
  /** Annotations qui seraient créées (rempli en simulation ET en exécution, pour le compte rendu). */
  aCreer: AnnotationAVenir[];
  /** PR fusionnées laissées sans annotation parce qu'elles ne changent aucune page (simulation ET exécution). */
  ecartees: AnnotationEcartee[];
  erreurs: string[];
}

type BaseReconstitution = Pick<typeof prisma, "site" | "seoChartAnnotation" | "seoRecommendation">;

const message = (err: unknown): string => maskSecrets(err instanceof Error ? err.message : String(err)).slice(0, 300);

export async function reconstituerAnnotationsDeploiement(opts: OptionsReconstitution, db: BaseReconstitution = prisma): Promise<BilanReconstitution> {
  const bilan: BilanReconstitution = { sites: 0, examinees: 0, creees: 0, dejaPresentes: 0, aCreer: [], ecartees: [], erreurs: [] };
  const port = opts.port ?? creerPortLecturePr();
  const sites = await db.site.findMany({
    where: { archivedAt: null, ...(opts.siteId ? { id: opts.siteId } : {}) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  for (const site of sites) {
    try {
      const info = await findSiteRepo(site.id);
      if (!info) continue;
      bilan.sites += 1;
      const prs = await port.listerFusionnees(info.repo, { depuis: opts.depuis, max: opts.maxParSite, brancheBase: info.defaultBranch });
      bilan.examinees += prs.length;
      const refs = prs.map((p) => refAnnotationPr(p.depot, p.numero));
      const presentes = new Set(
        (await db.seoChartAnnotation.findMany({ where: { siteId: site.id, ref: { in: refs } }, select: { ref: true } })).flatMap((r) => (r.ref ? [r.ref] : [])),
      );
      for (const pr of prs) {
        if (presentes.has(refAnnotationPr(pr.depot, pr.numero))) {
          bilan.dejaPresentes += 1;
          continue;
        }
        if (!pr.mergedAt) continue;
        const apercu: AnnotationAVenir = { siteId: site.id, depot: pr.depot, numero: pr.numero, date: pr.mergedAt.toISOString().slice(0, 10), titre: pr.titre };
        try {
          // Une PR Dependabot est écartée sans lecture ; pour les autres, la liste des fichiers décide (même règle en simulation).
          let raison = raisonSansEffet({ brancheTete: pr.brancheTete, fichiers: [] });
          const complete = raison ? null : await port.lire(pr.depot, pr.numero);
          // Anciens chemins des renommages compris : une page déplacée vers docs/ reste un changement de page.
          raison ??= raisonSansEffet({
            brancheTete: pr.brancheTete,
            fichiers: [...(complete?.fichiers ?? []), ...(complete?.anciensChemins ?? [])],
            fichiersTronques: complete?.fichiersTronques,
          });
          if (raison) {
            bilan.ecartees.push({ ...apercu, raison });
            continue;
          }
          if (opts.seche) {
            bilan.aCreer.push(apercu);
            continue;
          }
          const reco = await db.seoRecommendation.findFirst({ where: { siteId: site.id, prNumber: pr.numero }, select: { pageUrl: true } });
          const res = await annoterPrFusionnee(
            {
              siteId: site.id, depot: pr.depot, numero: pr.numero, titre: complete?.titre ?? pr.titre, url: complete?.url ?? pr.url,
              mergedAt: complete?.mergedAt ?? pr.mergedAt, commitSha: complete?.mergeCommitSha ?? pr.mergeCommitSha,
              fichiers: complete?.fichiers ?? [], pageUrl: reco?.pageUrl ?? null, origine: "RECONSTITUTION",
            },
            db,
          );
          if (res.cree) {
            bilan.creees += 1;
            bilan.aCreer.push(apercu);
          } else bilan.dejaPresentes += 1;
        } catch (err) {
          // GitHub injoignable (jeton, quota, panne) : inutile d'essayer les PR suivantes du site, une seule erreur au bilan.
          if (err instanceof GithubIndisponible) throw err;
          bilan.erreurs.push(`${site.name} PR n°${pr.numero} : ${message(err)}`);
        }
      }
    } catch (err) {
      bilan.erreurs.push(
        err instanceof GithubIndisponible ? `${site.name} : GitHub indisponible ou jeton absent (${message(err)}).` : `${site.name} : ${message(err)}`,
      );
    }
  }
  return bilan;
}
