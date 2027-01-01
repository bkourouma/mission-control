import { SubTabs } from "@/components/seo/shell/sub-tabs";
import { concurrentsHref, type ConcurrentView, type ConcurrentsParams } from "./params";

const TABS: ReadonlyArray<{ id: ConcurrentView; label: string }> = [
  { id: "comparaison", label: "Comparaison" },
  { id: "decouverte", label: "Découverte" },
  { id: "variations", label: "Variations" },
  { id: "domaine", label: "Vue d'un domaine" },
  { id: "ecart", label: "Écart de mots-clés" },
  { id: "historique", label: "Historique" },
  { id: "pages", label: "Nouvelles pages" },
];

/** Sous-onglets de l'écran Concurrents : de vrais liens, présentés comme ceux des autres sections. */
export function ConcurrentsTabsNav({ siteId, state }: { siteId: string; state: ConcurrentsParams }) {
  const tabs = TABS.map((t) => ({ ...t, href: concurrentsHref(siteId, state, { vue: t.id }) }));
  return <SubTabs label="Vues de l'écran Concurrents" tabs={tabs} active={state.vue} />;
}
