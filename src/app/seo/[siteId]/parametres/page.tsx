import type { Metadata } from "next";
import { Archive } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { DangerZone, PurgeNotice, SiteCompetitors, SiteFolderField, SiteForm, SiteSourcesSection } from "@/components/seo/sites";
import { SpendCounter } from "@/components/seo/spend/spend-counter";
import { UnderConstruction } from "@/components/seo/shell/under-construction";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { HttpError } from "@/lib/http";
import { getSite, listFolders } from "@/lib/seo/sites";
import { loadSpendSummary } from "@/lib/seo/spend-summary";
import type { SiteDetailDto } from "@/lib/seo/sites-types";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Paramètres" };
export const dynamic = "force-dynamic";

const SECTIONS = [
  { id: "general", label: "Général" },
  { id: "sources", label: "Sources de données" },
  { id: "concurrents", label: "Concurrents" },
  { id: "releves", label: "Relevés de positions" },
  { id: "audit", label: "Audit" },
  { id: "dossier", label: "Dossier" },
  { id: "zone-sensible", label: "Zone sensible" },
] as const;

function Section({ id, title, description, danger, children }: { id: string; title: string; description?: string; danger?: boolean; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-titre`} className="scroll-mt-24 space-y-3">
      <div>
        <h2 id={`${id}-titre`} className={cn("text-base font-semibold tracking-tight", danger && "text-destructive")}>
          {title}
        </h2>
        {description && <p className="mt-0.5 max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-border bg-card p-4 text-card-foreground md:p-5">{children}</div>;
}

export default async function SeoParametresPage({ params }: PageProps<"/seo/[siteId]/parametres">) {
  const { siteId } = await params;
  let site: SiteDetailDto;
  try {
    site = await getSite(siteId);
  } catch (err) {
    if (err instanceof HttpError && err.status === 404) notFound();
    throw err;
  }
  const [folders, spend] = await Promise.all([
    listFolders(),
    // Le compteur ne doit jamais empêcher d'ouvrir les paramètres : en cas d'erreur de lecture, la section l'indique.
    loadSpendSummary({ siteId: site.id, includeBreakdown: true }).catch(() => null),
  ]);
  const ref = { id: site.id, name: site.name, domain: site.domain, archived: site.archived };

  return (
    <div className="space-y-6 p-4 md:p-6">
      <SectionHeader title="Paramètres" description="La configuration du site : portée suivie, sources de données, concurrents et archivage." />

      {site.archived && (
        <div role="status" className="flex items-start gap-3 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm">
          <Archive className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <span className="font-medium">Ce site est archivé.</span>{" "}
            <span className="text-muted-foreground">Son historique est conservé, mais plus aucune mise à jour n&apos;a lieu. Désarchivez-le dans la zone sensible pour relancer les collectes.</span>
          </p>
        </div>
      )}

      <PurgeNotice purging={site.purging} />

      <div className="grid items-start gap-6 md:grid-cols-[11rem_minmax(0,1fr)]">
        <nav aria-label="Sections des paramètres" className="md:sticky md:top-4">
          <ul className="flex flex-wrap gap-1.5 md:flex-col md:gap-0.5">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  className="block rounded-lg border border-border px-2.5 py-1.5 text-sm text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:py-2.5 md:border-transparent"
                >
                  {s.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-8">
          <Section id="general" title="Général" description="Le nom, le domaine, la portée suivie, le pays et la langue cibles.">
            <Card>
              <SiteForm folders={folders} site={site} mode="edit" />
            </Card>
          </Section>

          <Section id="sources" title="Sources de données" description="Les comptes d'où viennent les chiffres de ce site.">
            <Card>
              <SiteSourcesSection site={site} repo={site.repo} />
            </Card>
          </Section>

          <Section id="concurrents" title="Concurrents" description="Jusqu'à 10 sites à comparer au vôtre.">
            <Card>
              <SiteCompetitors siteId={site.id} initial={site.competitors} />
            </Card>
          </Section>

          <Section
            id="releves"
            title="Relevés de positions (DataForSEO)"
            description="La dépense du mois, le plafond et l'état des relevés hebdomadaires. Le plafond est commun à tous vos sites."
          >
            <Card>
              {spend ? (
                <SpendCounter summary={spend} archived={site.archived} />
              ) : (
                <p role="status" className="text-sm text-muted-foreground">
                  Le compteur de dépense est momentanément indisponible. Rechargez la page dans un instant.
                </p>
              )}
            </Card>
          </Section>

          <Section id="audit" title="Audit" description="Le contrôle technique du site : quand il est lancé et comment les pages sont explorées.">
            <UnderConstruction description="Planification des audits, paramètres d'exploration (profondeur, vitesse, pages à exclure), rendu JavaScript, identifiants pour les pages protégées et niveau de chaque contrôle." />
          </Section>

          <Section id="dossier" title="Dossier" description="Rangez ce site dans un dossier de la page Projets.">
            <Card>
              <SiteFolderField siteId={site.id} folders={folders} folderId={site.folderId} />
            </Card>
          </Section>

          <Section id="zone-sensible" title="Zone sensible" description="Archiver ou supprimer ce site." danger>
            <DangerZone site={ref} />
          </Section>
        </div>
      </div>
    </div>
  );
}
