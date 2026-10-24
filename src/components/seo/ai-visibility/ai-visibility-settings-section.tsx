import { UnderConstruction } from "@/components/seo/shell/under-construction";

/** Coquille posée par le lot 0 : le lot propriétaire de ce dossier la remplace par l'écran réel. */
export function AiVisibilitySettingsSection({ siteId }: { siteId: string }) {
  void siteId;
  return <UnderConstruction description="Les réglages de la visibilité IA (modèles interrogés, invites) arriveront ici." />;
}
