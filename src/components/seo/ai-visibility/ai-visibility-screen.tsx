import { UnderConstruction } from "@/components/seo/shell/under-construction";

/** Coquille posée par le lot 0 : le lot propriétaire de ce dossier la remplace par l'écran réel. */
export function AiVisibilityScreen({ siteId }: { siteId: string }) {
  void siteId;
  return <UnderConstruction description="Le score de visibilité dans les IA, les invites suivies et les réponses arriveront ici." />;
}
