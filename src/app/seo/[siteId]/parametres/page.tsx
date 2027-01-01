import type { Metadata } from "next";
import { Archive } from "lucide-react";
import { notFound } from "next/navigation";
import { BrandTermsSection } from "@/components/seo/search-console/brand-terms-section";
import { AuditSettingsSection } from "@/components/seo/audit/settings-section";
import { AutopilotSiteSection } from "@/components/seo/autopilote/reglages/site";
import { DangerZone, PurgeNotice, SiteCompetitors, SiteFolderField, SiteForm, SiteSourcesSection } from "@/components/seo/sites";
import { AiVisibilitySettingsSection } from "@/components/seo/ai-visibility/ai-visibility-settings-section";
import { SpendCounter } from "@/components/seo/spend/spend-counter";
import { SettingsNav, SettingsSection } from "@/components/seo/sites/settings-section";
import { Alert } from "@/components/ui/alert";
import { PageShell } from "@/components/ui/page-shell";
import { Separator } from "@/components/ui/separator";
import { SectionHeader } from "@/components/seo/ui/section-header";
import { BrandingSection } from "@/components/seo/reports/branding-section";
import { AiSettingsSection } from "@/components/seo/writing/ai-settings-section";
import { WebVitalsSettings } from "@/components/seo/web-vitals";
import { WordPressSettingsSection } from "@/components/seo/wordpress/wordpress-settings-section";
import { HttpError } from "@/lib/http";
import { getAiState } from "@/lib/seo/ai/client";
import { getAiSpend } from "@/lib/seo/ai/spend";
import { getBrandTerms } from "@/lib/seo/gsc-brand-store";
import { getSite, listFolders } from "@/lib/seo/sites";
import { loadSpendSummary } from "@/lib/seo/spend-summary";
import type { SiteDetailDto } from "@/lib/seo/sites-types";

export const metadata: Metadata = { title: "Paramètres" };
export const dynamic = "force-dynamic";

const SECTIONS = [
  { id: "general", label: "Général" },
  { id: "sources", label: "Sources de données" },
  { id: "concurrents", label: "Concurrents" },
  { id: "termes-de-marque", label: "Termes de marque" },
  { id: "releves", label: "Relevés de positions" },
  { id: "audit", label: "Audit" },
  { id: "autopilote", label: "Autopilote" },
  { id: "ia", label: "IA" },
  { id: "vitesse-reelle", label: "Vitesse réelle" },
  { id: "wordpress", label: "WordPress" },
  { id: "structure", label: "Structure" },
  { id: "dossier", label: "Dossier" },
  { id: "zone-sensible", label: "Zone sensible" },
] as const;

const NAV_GROUPS: readonly { label: string; from: (typeof SECTIONS)[number]["id"] }[] = [
  { label: "Le site", from: "general" },
  { label: "Suivi et analyses", from: "releves" },
  { label: "Publication et rapports", from: "wordpress" },
  { label: "Rangement et archivage", from: "dossier" },
];

/** Le sommaire reprend l'ordre des sections, découpé aux débuts de groupe. */
function navGroups() {
  const starts = NAV_GROUPS.map((g) => SECTIONS.findIndex((s) => s.id === g.from));
  return NAV_GROUPS.map((g, i) => ({ label: g.label, items: SECTIONS.slice(starts[i], starts[i + 1]) }));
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
  const [folders, spend, aiSpend, brand] = await Promise.all([
    listFolders(),
    // Le compteur ne doit jamais empêcher d'ouvrir les paramètres : en cas d'erreur de lecture, la section l'indique.
    loadSpendSummary({ siteId: site.id, includeBreakdown: true }).catch(() => null),
    // Même principe pour le compteur IA : jamais bloquant.
    getAiSpend().catch(() => null),
    // Les termes de marque se rechargent côté navigateur si la lecture échoue : jamais bloquant non plus.
    getBrandTerms(siteId).catch(() => null),
  ]);
  const aiState = getAiState();
  const ref = { id: site.id, name: site.name, domain: site.domain, archived: site.archived };

  return (
    <PageShell>
      <SectionHeader title="Paramètres" description="La configuration du site : portée suivie, sources de données, concurrents et archivage." />

      {site.archived && (
        <Alert variant="info" icon={<Archive />} title="Ce site est archivé.">
          Son historique est conservé, mais plus aucune mise à jour n&apos;a lieu. Désarchivez-le dans la <a href="#zone-sensible" className="underline underline-offset-4">zone sensible</a> pour relancer les collectes.
        </Alert>
      )}

      <PurgeNotice purging={site.purging} />

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-6">
        <SettingsNav groups={navGroups()} />

        <div className="min-w-0 space-y-4">
          <SettingsSection id="general" title="Général" description="Le nom, le domaine, la portée suivie, le pays et la langue cibles.">
            <SiteForm folders={folders} site={site} mode="edit" />
          </SettingsSection>

          <SettingsSection id="sources" title="Sources de données" description="Les comptes d'où viennent les chiffres de ce site.">
            <SiteSourcesSection site={site} repo={site.repo} />
          </SettingsSection>

          <SettingsSection id="concurrents" title="Concurrents" description="Jusqu'à 10 sites à comparer au vôtre.">
            <SiteCompetitors siteId={site.id} initial={site.competitors} />
          </SettingsSection>

          <SettingsSection
            id="termes-de-marque"
            title="Termes de marque"
            description="Les recherches qui contiennent ces termes (le nom du site, de l'entreprise, d'un produit) sont comptées comme recherches de marque : Search Console les sépare des autres pour mesurer le trafic gagné hors de votre nom."
          >
            <BrandTermsSection siteId={site.id} initial={brand ?? undefined} hideHeading />
          </SettingsSection>

          <SettingsSection
            id="releves"
            collapsible
            title="Relevés de positions"
            description="La dépense du mois, le plafond et l'état des relevés hebdomadaires. Le plafond est commun à tous vos sites."
          >
            {spend ? (
                <SpendCounter summary={spend} archived={site.archived} />
              ) : (
                <p role="status" className="text-sm text-muted-foreground">
                  Le compteur de dépense est momentanément indisponible. Rechargez la page dans un instant.
                </p>
              )}
          </SettingsSection>

          <SettingsSection
            id="audit"
            collapsible
            title="Audit"
            description="Le contrôle technique du site : quand il est lancé et comment les pages sont explorées."
          >
            <AuditSettingsSection siteId={site.id} archived={site.archived} />
          </SettingsSection>

          {/* Jamais repliée : « Suspendre les fusions » est une commande d'arrêt, visible dès l'ouverture. */}
          <SettingsSection
            id="autopilote"
            title="Autopilote"
            description="Ce que l'autopilote fait seul sur ce site : suspendre les fusions et ajuster les plafonds, sans toucher aux autres sites."
          >
            <AutopilotSiteSection siteId={site.id} archived={site.archived} />
          </SettingsSection>

          <SettingsSection
            id="ia"
            collapsible
            title="IA"
            description="La rédaction assistée par IA : état de la connexion, modèle utilisé et dépense du mois. Réglage commun à tous les sites."
          >
            <AiSettingsSection siteId={site.id} state={aiState} spend={aiSpend} />
            <Separator className="my-5" />
            <AiVisibilitySettingsSection siteId={site.id} />
          </SettingsSection>

          <SettingsSection
            id="vitesse-reelle"
            collapsible
            title="Vitesse réelle"
            description="Mesurez la vitesse de vos pages chez vos visiteurs : activez la mesure et copiez la balise à coller sur votre site."
          >
            <WebVitalsSettings siteId={site.id} />
          </SettingsSection>

          <SettingsSection
            id="wordpress"
            collapsible
            title="WordPress"
            description="Envoyez vos textes validés en brouillon sur votre site WordPress. Vous publiez ensuite depuis WordPress."
          >
            <WordPressSettingsSection siteId={site.id} archived={site.archived} />
          </SettingsSection>

          <SettingsSection
            id="structure"
            collapsible
            title="Structure (logo et couleurs)"
            description="Le logo et les couleurs qui habillent vos rapports. Réglage commun à tous vos sites."
          >
            <BrandingSection />
          </SettingsSection>

          <SettingsSection id="dossier" title="Dossier" description="Rangez ce site dans un dossier de la page Projets.">
            <SiteFolderField siteId={site.id} folders={folders} folderId={site.folderId} />
          </SettingsSection>

          <SettingsSection id="zone-sensible" title="Zone sensible" description="Archiver ou supprimer ce site. Ces actions demandent une confirmation." danger>
            <DangerZone site={ref} />
          </SettingsSection>
        </div>
      </div>
    </PageShell>
  );
}
