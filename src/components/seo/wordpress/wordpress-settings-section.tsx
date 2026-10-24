import { WordPressSettings } from "./wordpress-settings";

/** Section « WordPress » des Paramètres : délègue à l'écran de réglages (connexion, test, catégorie par défaut). */
export function WordPressSettingsSection({ siteId, archived = false }: { siteId: string; archived?: boolean }) {
  return <WordPressSettings siteId={siteId} archived={archived} />;
}
