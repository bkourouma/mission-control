import { Panel } from "@/components/seo/rank/panel";
import { weekLabel } from "@/components/seo/rank/logic";
import { excludedLabel } from "@/lib/seo/rank-metrics-average";
import type { PagesView } from "@/lib/seo/rank-metrics-types";
import { RankedPagesTable, TargetsTable } from "./pages-tables";

/** Écran Pages : pages classées (avec détail des mots-clés) et comparaison page cible / page classée. */
export function PagesScreen({ view }: { view: PagesView }) {
  return (
    <div className="space-y-6">
      <Panel title="Pages classées" description={`Les pages de votre site qui apparaissent dans Google, d'après le relevé de la ${weekLabel(view.week).replace(/.$/, "")}. Dépliez une page pour voir ses mots-clés.`}>
        <RankedPagesTable pages={view.pages} />
      </Panel>
      <Panel
        title="Page cible prévue et page réellement classée"
        description="Pour chaque mot-clé, la page que vous aviez prévue est-elle celle que Google classe ? Une autre page peut avoir pris sa place : c'est un signe de cannibalisation ou d'un contenu mal ciblé."
      >
        {view.excludedTargets > 0 && <p className="mb-3 text-xs text-muted-foreground">{excludedLabel(view.excludedTargets)}</p>}
        <TargetsTable targets={view.targets} states={view.states} />
      </Panel>
    </div>
  );
}
