import { UnderConstruction } from "@/components/seo/shell/under-construction";

/** Coquille posée par le lot 0 : le lot propriétaire de ce dossier la remplace par l'écran réel. */
export function WordPressSettingsSection({ siteId }: { siteId: string }) {
  void siteId;
  return <UnderConstruction description="La connexion à WordPress (adresse, utilisateur, mot de passe d'application) arrivera ici." />;
}
