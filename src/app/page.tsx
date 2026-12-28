import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Inbox } from "lucide-react";
import { Suspense } from "react";
import { systemAttention } from "@/components/dashboard/attention";
import { AttentionPanel } from "@/components/dashboard/attention-panel";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { OpenClawPanel, ProjectsPanel, VpsHealthTile, WhatsAppAlertsTile, WhatsAppPanel } from "@/components/dashboard/blocks";
import { EmailStatTiles } from "@/components/dashboard/email-stat-tiles";
import { HomeEmailFeed } from "@/components/dashboard/home-email-feed";
import { Panel } from "@/components/dashboard/panel";
import { RetryError } from "@/components/dashboard/retry-error";
import { PageHeader } from "@/components/ui/page-header";
import { PageShell } from "@/components/ui/page-shell";
import { Skeleton } from "@/components/ui/skeleton";
import { StatCard } from "@/components/ui/stat-card";
import { getDashboardData } from "@/lib/dashboard";
import { ago } from "@/lib/format";
import { listProjects } from "@/lib/projects";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const today = format(new Date(), "EEEE d MMMM", { locale: fr });

  return (
    <PageShell size="wide">
      <AutoRefresh />
      <PageHeader title="Centre de pilotage" description={`${today.charAt(0).toUpperCase()}${today.slice(1)} · ce qui demande votre attention`} />
      <Suspense fallback={<HomeSkeleton />}>
        <HomeContent />
      </Suspense>
    </PageShell>
  );
}

async function HomeContent() {
  // Le bloc « À traiter » regarde tous les projets (mêmes chiffres que /projects), pas seulement les 4 affichés.
  const loaded = await Promise.all([getDashboardData(), listProjects()]).catch((error: unknown) => {
    console.error("Accueil : lecture des données impossible", error);
    return null;
  });
  if (!loaded) return <RetryError />;
  const [data, allProjects] = loaded;

  const { health } = data;
  const attention = systemAttention({
    health: { state: health.state, message: health.message, lastSeen: health.receivedAt ? ago(health.receivedAt.toISOString()) : null },
    errorCount24h: data.errorCount24h,
    tasks: data.tasks,
    projects: allProjects,
  });

  return (
    <>
      <AttentionPanel system={attention} serverState={health.state} />

      <section aria-label="Chiffres clés" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VpsHealthTile health={health} className="col-span-2 sm:col-span-1" />
        <EmailStatTiles />
        <WhatsAppAlertsTile alerts={data.alerts} className="col-span-2 sm:col-span-1" />
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Emails importants" icon={<Inbox />} href="/inbox" hrefLabel="Boîte globale">
          <HomeEmailFeed />
        </Panel>
        <OpenClawPanel data={data} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ProjectsPanel projects={data.projects} />
        <WhatsAppPanel messages={data.messages} />
      </div>
    </>
  );
}

/** Squelette à la forme de la page : bloc « À traiter », quatre chiffres clés, quatre listes. */
function HomeSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label="Chargement du centre de pilotage" className="flex flex-col gap-6">
      <Skeleton className="h-40 rounded-xl" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {["Serveur", "Emails non lus", "Emails à traiter", "Alertes"].map((label) => (
          <StatCard key={label} label={label} value="" loading />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-72 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
