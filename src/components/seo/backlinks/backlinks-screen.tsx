import { UnderConstruction } from "@/components/seo/shell/under-construction";

/** Coquille posée par le lot 0 : le lot propriétaire de ce dossier la remplace par l'écran réel. */
export function BacklinksScreen({ siteId }: { siteId: string }) {
  void siteId;
  return <UnderConstruction description="Les backlinks, les domaines référents et l'autorité de votre domaine arriveront ici." />;
}
