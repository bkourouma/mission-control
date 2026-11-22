import { format } from "date-fns";
import { fr } from "date-fns/locale";
import { Inbox } from "lucide-react";
import { OpenClawPanel, ProjectsPanel, VpsHealthTile, WhatsAppAlertsTile, WhatsAppPanel } from "@/components/dashboard/blocks";
import { AutoRefresh } from "@/components/dashboard/auto-refresh";
import { EmailStatTiles } from "@/components/dashboard/email-stat-tiles";
import { HomeEmailFeed } from "@/components/dashboard/home-email-feed";
import { Panel } from "@/components/dashboard/panel";
import { getDashboardData } from "@/lib/dashboard";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const data = await getDashboardData();
  const today = format(new Date(), "EEEE d MMMM", { locale: fr });

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 p-4 md:p-6">
      <AutoRefresh />

      <header className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl">Centre de pilotage</h1>
        <p className="text-sm text-muted-foreground first-letter:uppercase">{today}</p>
      </header>

      {/* 1 · Bandeau de statut */}
      <section aria-label="Statut du système et des messages" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <VpsHealthTile health={data.health} />
        <EmailStatTiles />
        <WhatsAppAlertsTile alerts={data.alerts} />
      </section>

      {/* 2 · Emails importants  |  3 · OpenClaw & VPS */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Emails importants" icon={<Inbox />} href="/inbox" hrefLabel="Boîte globale">
          <HomeEmailFeed />
        </Panel>
        <OpenClawPanel data={data} />
      </div>

      {/* 4 · Projets  |  Alertes WhatsApp */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ProjectsPanel projects={data.projects} />
        <WhatsAppPanel messages={data.messages} />
      </div>
    </div>
  );
}
