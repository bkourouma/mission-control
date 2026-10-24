import { UnderConstruction } from "@/components/seo/shell/under-construction";

/** Coquille posée par le lot 0 : le lot propriétaire de ce dossier la remplace par l'écran réel. */
export function StructuredScreen({ siteId }: { siteId: string }) {
  void siteId;
  return <UnderConstruction description="Le contrôle des données structurées (JSON-LD, microdata, RDFa) de vos pages arrivera ici." />;
}
