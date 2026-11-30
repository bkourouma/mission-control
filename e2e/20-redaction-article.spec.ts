import type { Page, Request } from "@playwright/test";
import { EXCEPTIONS_HTTP, creerSite, etape, expect, test, uniq } from "./support";

/**
 * Exception documentée du garde-fou, limitée à CE fichier (ajoutée avant, retirée après) : sans clé OpenRouter, la route de
 * propositions de titres répond volontairement 503 « service non configuré » ; l'écran doit alors afficher « IA non configurée ».
 * Ce 503 est le comportement attendu et vérifié ci-dessous (message affiché) : toute autre réponse >= 500 reste une erreur.
 */
const ia503Attendu = (url: string, status: number) => status === 503 && /\/redaction\/titres(\?|$)/.test(url);
test.beforeAll(() => {
  EXCEPTIONS_HTTP.push(ia503Attendu);
});
test.afterAll(() => {
  const i = EXCEPTIONS_HTTP.indexOf(ia503Attendu);
  if (i >= 0) EXCEPTIONS_HTTP.splice(i, 1);
});

/**
 * Rédaction d'un article : création d'un document, écriture dans l'éditeur, enregistrement, statut, persistance,
 * panneaux latéraux (Notes, Titres, Originalité, Versions), restauration d'une version, suppression.
 * Tout se pilote par l'interface ; seul le site de départ est créé par l'API (creerSite).
 */

const REDACTION = (siteId: string) => `/seo/${siteId}/redaction`;

/** Ouvre le dialogue « Nouveau document » depuis la liste, remplit le formulaire et le soumet ; renvoie l'id du document. */
async function creerDocumentParInterface(
  page: Page,
  siteId: string,
  opts: { motCle: string; titre: string; type: "Article" | "Autre contenu"; langue: string },
): Promise<string> {
  await page.getByRole("button", { name: "Nouveau document" }).click();
  const dialogue = page.getByRole("dialog", { name: "Nouveau document" });
  await expect(dialogue).toBeVisible();
  await dialogue.getByLabel("Mot-clé cible").fill(opts.motCle);
  await dialogue.getByLabel("Titre (facultatif)").fill(opts.titre);
  await dialogue.getByLabel("Type", { exact: true }).selectOption({ label: opts.type });
  await dialogue.getByLabel("Langue").selectOption({ label: opts.langue });
  await dialogue.getByRole("button", { name: "Créer le document" }).click();
  await page.waitForURL(new RegExp(`${REDACTION(siteId)}/[^/]+$`));
  return page.url().split("/").pop() as string;
}

/** Zone de texte Tiptap de l'article. */
const editeur = (page: Page) => page.getByRole("textbox", { name: "Texte de l'article" });

test("rédaction : création, écriture, enregistrement, statut, persistance et liste filtrable", async ({ page, request }) => {
  const site = await etape("création du site de départ (seule exception : par l'API)", () => creerSite(request));
  const motCle = uniq("agence immobiliere abidjan");
  const titreInitial = `Guide ${uniq("achat")}`;
  const titreFinal = `Acheter un appartement à Abidjan ${uniq("t")}`;

  await etape("la liste est vide : message « Aucun document » et bouton « Écrire un premier contenu »", async () => {
    await page.goto(REDACTION(site.id));
    // Le h1 de la page est « Rédaction » (layout de la route) ; « Documents de rédaction » est le titre de l'onglet (h2).
    await expect(page.getByRole("heading", { name: "Rédaction", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Documents de rédaction", level: 2 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Aucun document" })).toBeVisible();
    await expect(page.getByText("Aucun document : écrivez votre premier contenu à partir d'un mot-clé.")).toBeVisible();
  });

  await etape("« Écrire un premier contenu » ouvre le dialogue « Nouveau document »", async () => {
    await page.getByRole("button", { name: "Écrire un premier contenu" }).click();
    await expect(page.getByRole("dialog", { name: "Nouveau document" })).toBeVisible();
  });

  await etape("soumettre sans mot-clé affiche une erreur claire et n'envoie aucune création", async () => {
    const creations: string[] = [];
    const surRequete = (r: Request) => {
      if (r.method() === "POST" && r.url().includes("/redaction/documents")) creations.push(r.url());
    };
    page.on("request", surRequete);
    const dialogue = page.getByRole("dialog", { name: "Nouveau document" });
    const motCleChamp = dialogue.getByLabel("Mot-clé cible");
    // La validation est faite dans le navigateur : le message d'erreur n'apparaît qu'une fois la soumission traitée,
    // donc après l'instant où une création serait partie. Le compteur est relevé à ce moment-là.
    await dialogue.getByRole("button", { name: "Créer le document" }).click();
    await expect(dialogue.getByRole("alert")).toHaveText("Indiquez le mot-clé cible.");
    await expect(motCleChamp).toHaveAttribute("aria-invalid", "true");
    await expect(dialogue).toBeVisible();
    expect(creations).toEqual([]);
    // Un mot-clé fait d'espaces est refusé de la même façon : l'erreur, effacée par la saisie, réapparaît.
    await motCleChamp.fill("   ");
    await expect(dialogue.getByRole("alert")).toHaveCount(0);
    await dialogue.getByRole("button", { name: "Créer le document" }).click();
    await expect(dialogue.getByRole("alert")).toHaveText("Indiquez le mot-clé cible.");
    expect(creations).toEqual([]);
    page.off("request", surRequete);
    // Preuve côté serveur : après rechargement, la liste est toujours vide.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Aucun document" })).toBeVisible();
    await page.getByRole("button", { name: "Écrire un premier contenu" }).click();
    await expect(dialogue).toBeVisible();
  });

  const docId = await etape("remplir le formulaire (mot-clé, titre, type Article, langue Français) et créer", async () => {
    const dialogue = page.getByRole("dialog", { name: "Nouveau document" });
    await dialogue.getByLabel("Mot-clé cible").fill(motCle);
    // L'erreur disparaît dès que le champ est corrigé.
    await expect(dialogue.getByRole("alert")).toHaveCount(0);
    await dialogue.getByLabel("Titre (facultatif)").fill(titreInitial);
    await dialogue.getByLabel("Type", { exact: true }).selectOption({ label: "Article" });
    await dialogue.getByLabel("Langue").selectOption({ label: "Français" });
    await dialogue.getByRole("button", { name: "Créer le document" }).click();
    await page.waitForURL(new RegExp(`${REDACTION(site.id)}/[^/]+$`));
    return page.url().split("/").pop() as string;
  });

  await etape("l'éditeur s'ouvre sur le document créé (titre, mot-clé, statut Brouillon, 0 mot)", async () => {
    await expect(page.getByLabel("Titre du document")).toHaveValue(titreInitial);
    await expect(page.getByText(motCle).first()).toBeVisible();
    await expect(page.getByLabel("Statut", { exact: true })).toHaveValue("DRAFT");
    await expect(page.locator("header").getByText(/^0 mot$/)).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Aucune modification" })).toBeVisible();
  });

  await etape("modifier le titre du document : l'indicateur passe à « Modifications non enregistrées »", async () => {
    await page.getByLabel("Titre du document").fill(titreFinal);
    await expect(page.getByRole("status").filter({ hasText: "Modifications non enregistrées" })).toBeVisible();
  });

  await etape("écrire un article au clavier : titre H2 (« ## »), paragraphe, puis liste (« - »)", async () => {
    await editeur(page).click();
    await page.keyboard.type("## Pourquoi acheter à Abidjan");
    await page.keyboard.press("Enter");
    await page.keyboard.type(
      "Abidjan attire de nombreux acheteurs grâce à son marché immobilier dynamique et à ses quartiers variés. ",
    );
    await page.keyboard.type("Voici les points essentiels avant de signer un compromis de vente.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("## Les critères de choix");
    await page.keyboard.press("Enter");
    await page.keyboard.type("- L'emplacement du quartier");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Le budget disponible");
    await page.keyboard.press("Enter");
    // Une deuxième Entrée sur une puce vide sort de la liste.
    await page.keyboard.press("Enter");
    await page.keyboard.type("Prenez le temps de comparer plusieurs biens avant de décider.");
  });

  await etape("mise en forme par la barre d'outils : titre de niveau 2, gras et liste numérotée", async () => {
    const barre = page.getByRole("toolbar", { name: "Mise en forme du texte" });
    await expect(barre).toBeVisible();
    await page.keyboard.press("Enter");
    await barre.getByRole("button", { name: "Titre de niveau 2" }).click();
    await expect(barre.getByRole("button", { name: "Titre de niveau 2" })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.type("Les étapes de l'achat");
    await page.keyboard.press("Enter");
    await barre.getByRole("button", { name: "Liste numérotée" }).click();
    await page.keyboard.type("Visiter");
    await page.keyboard.press("Enter");
    await barre.getByRole("button", { name: "Gras" }).click();
    await page.keyboard.type("Négocier");
    await barre.getByRole("button", { name: "Gras" }).click();
  });

  await etape("le contenu de l'éditeur contient bien 3 titres H2, une liste à puces, une liste numérotée et du gras", async () => {
    const zone = editeur(page);
    await expect(zone.locator("h2")).toHaveText([
      "Pourquoi acheter à Abidjan",
      "Les critères de choix",
      "Les étapes de l'achat",
    ]);
    await expect(zone.locator("ul > li")).toHaveText(["L'emplacement du quartier", "Le budget disponible"]);
    await expect(zone.locator("ol > li")).toHaveText(["Visiter", "Négocier"]);
    await expect(zone.locator("strong")).toHaveText("Négocier");
  });

  await etape("le compteur de mots et le panneau Notes réagissent sans erreur", async () => {
    await expect(page.locator("header").getByText(/^\d+ mots$/)).toBeVisible();
    await expect(page.locator("header").getByText(/^0 mot$/)).toHaveCount(0);
    const notes = page.getByRole("complementary", { name: "Notes en direct" });
    await expect(notes).toBeVisible();
    await expect(page.getByRole("tab", { name: "Notes" })).toHaveAttribute("aria-selected", "true");
  });

  await etape("passer le statut de Brouillon à En relecture, puis Enregistrer", async () => {
    await page.getByLabel("Statut", { exact: true }).selectOption({ label: "En relecture" });
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Enregistré à \d{2}:\d{2}$/ })).toBeVisible();
  });

  await etape("après rechargement : titre, contenu (H2, listes, gras) et statut En relecture sont conservés", async () => {
    await page.reload();
    await expect(page.getByLabel("Titre du document")).toHaveValue(titreFinal);
    await expect(page.getByLabel("Statut", { exact: true })).toHaveValue("IN_REVIEW");
    await expect(editeur(page).locator("h2")).toHaveText([
      "Pourquoi acheter à Abidjan",
      "Les critères de choix",
      "Les étapes de l'achat",
    ]);
    await expect(editeur(page).locator("ul > li")).toHaveCount(2);
    await expect(editeur(page).locator("ol > li")).toHaveText(["Visiter", "Négocier"]);
    await expect(editeur(page).locator("strong")).toHaveText("Négocier");
    await expect(editeur(page)).toContainText("Prenez le temps de comparer plusieurs biens avant de décider.");
    await expect(page.locator("header").getByText(/^0 mot$/)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Aucune modification" })).toBeVisible();
  });

  await etape("En relecture → Validé, Enregistrer, recharger : le statut Validé persiste", async () => {
    await page.getByLabel("Statut", { exact: true }).selectOption({ label: "Validé" });
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Enregistré à \d{2}:\d{2}$/ })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Statut", { exact: true })).toHaveValue("VALIDATED");
    await expect(page.getByLabel("Titre du document")).toHaveValue(titreFinal);
  });

  await etape("retour à la liste : le document y figure avec son titre, son mot-clé et son badge Validé", async () => {
    await page.getByRole("link", { name: "Tous les documents" }).click();
    await page.waitForURL(new RegExp(`${REDACTION(site.id)}$`));
    const ligne = page.getByRole("row").filter({ hasText: titreFinal });
    await expect(ligne).toHaveCount(1);
    await expect(ligne.getByRole("link", { name: titreFinal })).toHaveAttribute("href", `${REDACTION(site.id)}/${docId}`);
    await expect(ligne).toContainText(motCle);
    await expect(ligne).toContainText("Article");
    await expect(ligne).toContainText("Validé");
    await expect(ligne).not.toContainText(/\b0 mot\b/);
  });

  const motCle2 = uniq("syndic copropriete");
  const titre2 = `Autre contenu ${uniq("c")}`;
  await etape("créer un second document (type Autre contenu) pour tester les filtres", async () => {
    await creerDocumentParInterface(page, site.id, { motCle: motCle2, titre: titre2, type: "Autre contenu", langue: "Français" });
    await expect(page.getByLabel("Titre du document")).toHaveValue(titre2);
    await expect(page.getByLabel("Statut", { exact: true })).toHaveValue("DRAFT");
    await page.getByRole("link", { name: "Tous les documents" }).click();
    await page.waitForURL(new RegExp(`${REDACTION(site.id)}$`));
    await expect(page.getByRole("status").filter({ hasText: "2 documents sur 2" })).toBeVisible();
  });

  await etape("filtre Rechercher : par titre puis par mot-clé", async () => {
    await page.getByLabel("Rechercher").fill("copropriete");
    await expect(page.getByRole("status").filter({ hasText: "1 document sur 2" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: titre2 })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: titreFinal })).toHaveCount(0);
    await page.getByLabel("Rechercher").fill("Acheter un appartement");
    await expect(page.getByRole("row").filter({ hasText: titreFinal })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: titre2 })).toHaveCount(0);
    await page.getByLabel("Rechercher").fill("zzz-introuvable");
    await expect(page.getByText("Aucun document ne correspond à ces filtres.")).toBeVisible();
    await page.getByLabel("Rechercher").fill("");
    await expect(page.getByRole("status").filter({ hasText: "2 documents sur 2" })).toBeVisible();
  });

  await etape("filtre Type : Article puis Autre contenu", async () => {
    await page.getByLabel("Type", { exact: true }).selectOption({ label: "Article" });
    await expect(page.getByRole("row").filter({ hasText: titreFinal })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: titre2 })).toHaveCount(0);
    await page.getByLabel("Type", { exact: true }).selectOption({ label: "Autre contenu" });
    await expect(page.getByRole("row").filter({ hasText: titre2 })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: titreFinal })).toHaveCount(0);
    await page.getByLabel("Type", { exact: true }).selectOption({ label: "Tous les types" });
  });

  await etape("filtre Statut : Validé puis Brouillon", async () => {
    await page.getByLabel("Statut", { exact: true }).selectOption({ label: "Validé" });
    await expect(page.getByRole("row").filter({ hasText: titreFinal })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: titre2 })).toHaveCount(0);
    await page.getByLabel("Statut", { exact: true }).selectOption({ label: "Brouillon" });
    await expect(page.getByRole("row").filter({ hasText: titre2 })).toHaveCount(1);
    await expect(page.getByRole("row").filter({ hasText: titreFinal })).toHaveCount(0);
    await page.getByLabel("Statut", { exact: true }).selectOption({ label: "Tous les statuts" });
    await expect(page.getByRole("status").filter({ hasText: "2 documents sur 2" })).toBeVisible();
  });
});

test("rédaction : panneaux Notes / Titres / Originalité / Versions et restauration d'une version", async ({ page, request }) => {
  const site = await etape("création du site de départ (par l'API)", () => creerSite(request));
  const motCle = uniq("location voiture abidjan");
  const titre = `Louer une voiture ${uniq("t")}`;
  const texteV1 = "Premier texte sauvegardé : louer une voiture à Abidjan demande un permis valide.";
  const texteV2 = "Second texte totalement différent qui remplace le premier.";

  await etape("créer le document par l'interface et arriver dans l'éditeur", async () => {
    await page.goto(REDACTION(site.id));
    await page.getByRole("button", { name: "Écrire un premier contenu" }).click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau document" });
    await dialogue.getByLabel("Mot-clé cible").fill(motCle);
    await dialogue.getByLabel("Titre (facultatif)").fill(titre);
    await dialogue.getByRole("button", { name: "Créer le document" }).click();
    await page.waitForURL(new RegExp(`${REDACTION(site.id)}/[^/]+$`));
    await expect(page.getByLabel("Titre du document")).toHaveValue(titre);
  });

  await etape("onglet Notes : ouvert par défaut, le panneau « Notes en direct » est visible", async () => {
    await expect(page.getByRole("tab", { name: "Notes" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("complementary", { name: "Notes en direct" })).toBeVisible();
  });

  await etape("onglet Versions sans enregistrement : message « Aucune version pour l'instant »", async () => {
    await page.getByRole("tab", { name: "Versions" }).click();
    await expect(page.getByText("Aucune version pour l'instant.")).toBeVisible();
  });

  await etape("écrire un premier texte puis Enregistrer", async () => {
    await editeur(page).click();
    await page.keyboard.type(texteV1);
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Enregistré à \d{2}:\d{2}$/ })).toBeVisible();
  });

  await etape("onglet Versions : une version « Enregistrement manuel » est listée avec son compteur de mots", async () => {
    const liste = page.getByRole("list", { name: "Versions, de la plus récente à la plus ancienne" });
    await expect(liste.getByRole("listitem")).toHaveCount(1);
    await expect(liste.getByRole("button").first()).toContainText("Enregistrement manuel");
    await expect(liste.getByRole("button").first()).toContainText(/\d+ mots/);
    await expect(liste.getByText("Version d'origine conservée")).toBeVisible();
  });

  await etape("remplacer le texte par un second texte, puis Enregistrer : deux versions", async () => {
    await editeur(page).click();
    await page.keyboard.press("Control+A");
    await page.keyboard.type(texteV2);
    await expect(editeur(page)).toHaveText(texteV2);
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Enregistré à \d{2}:\d{2}$/ })).toBeVisible();
    const liste = page.getByRole("list", { name: "Versions, de la plus récente à la plus ancienne" });
    await expect(liste.getByRole("listitem")).toHaveCount(2);
  });

  await etape("onglet Titres : sans IA configurée, « Proposer des titres » affiche « IA non configurée » (pas d'erreur serveur)", async () => {
    await page.getByRole("tab", { name: "Titres" }).click();
    const panneau = page.getByRole("region", { name: "Titres et descriptions" });
    await expect(panneau.getByRole("heading", { name: "Titres et descriptions" })).toBeVisible();
    await panneau.getByRole("button", { name: "Proposer des titres et descriptions" }).click();
    const alerte = panneau.getByRole("alert");
    await expect(alerte).toContainText("IA non configurée");
    await expect(alerte).toContainText("OPENROUTER_API_KEY");
    await expect(alerte.getByRole("link", { name: "Ouvrir les Paramètres" })).toBeVisible();
  });

  await etape("onglet Originalité : analyse demandée sans service configuré, message clair (pas d'erreur serveur)", async () => {
    await page.getByRole("tab", { name: "Originalité" }).click();
    const panneau = page.getByRole("region", { name: "Originalité du texte" });
    await expect(panneau).toBeVisible();
    await expect(panneau.getByText("Ce texte n'a pas encore été analysé.")).toBeVisible();
    await panneau.getByRole("button", { name: "Analyser l'originalité" }).click();
    // Sans clé DataForSEO, le devis signale clairement que l'analyse ne peut pas être lancée : jamais un blocage muet.
    const alerte = panneau.getByRole("alert");
    await expect(alerte).toContainText("n'est pas configuré");
    await expect(alerte).not.toContainText(/Erreur 5\d\d|undefined|\[object/);
    await expect(panneau.getByRole("button", { name: /Lancer l'analyse/ })).toBeDisabled();
  });

  await etape("onglet Versions : ouvrir la première version (la plus ancienne) montre son aperçu", async () => {
    await page.getByRole("tab", { name: "Versions" }).click();
    const liste = page.getByRole("list", { name: "Versions, de la plus récente à la plus ancienne" });
    // La plus ancienne est en bas de liste : c'est celle qui porte la mention « Version d'origine conservée ».
    const ancienne = liste.getByRole("listitem").last().getByRole("button");
    await expect(ancienne).toContainText("Version d'origine conservée");
    await ancienne.click();
    await expect(page.getByLabel("Aperçu de la version")).toContainText(texteV1);
  });

  await etape("restaurer la première version : confirmation, puis le texte de l'éditeur revient au premier texte", async () => {
    await page.getByRole("button", { name: "Restaurer cette version" }).click();
    await expect(page.getByText("Votre texte actuel sera conservé dans une nouvelle version avant la restauration.")).toBeVisible();
    await page.getByRole("button", { name: "Confirmer la restauration" }).click();
    await expect(editeur(page)).toHaveText(texteV1);
    await expect(editeur(page)).not.toContainText("Second texte");
  });

  await etape("la restauration conserve le texte remplacé dans une nouvelle version (3 versions)", async () => {
    const liste = page.getByRole("list", { name: "Versions, de la plus récente à la plus ancienne" });
    await expect(liste.getByRole("listitem")).toHaveCount(3);
  });

  await etape("après rechargement, le texte restauré persiste (et pas le second texte)", async () => {
    await page.reload();
    await expect(editeur(page)).toHaveText(texteV1);
    await expect(editeur(page)).not.toContainText("Second texte");
    await expect(page.getByLabel("Titre du document")).toHaveValue(titre);
  });
});

test("rédaction : suppression d'un document depuis la liste", async ({ page, request }) => {
  const site = await etape("création du site de départ (par l'API)", () => creerSite(request));
  const motCle = uniq("notaire abidjan");
  const titre = `A supprimer ${uniq("s")}`;

  await etape("créer un document par l'interface puis revenir à la liste", async () => {
    await page.goto(REDACTION(site.id));
    await page.getByRole("button", { name: "Écrire un premier contenu" }).click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau document" });
    await dialogue.getByLabel("Mot-clé cible").fill(motCle);
    await dialogue.getByLabel("Titre (facultatif)").fill(titre);
    await dialogue.getByRole("button", { name: "Créer le document" }).click();
    await page.waitForURL(new RegExp(`${REDACTION(site.id)}/[^/]+$`));
    await page.getByRole("link", { name: "Tous les documents" }).click();
    await page.waitForURL(new RegExp(`${REDACTION(site.id)}$`));
    await expect(page.getByRole("row").filter({ hasText: titre })).toHaveCount(1);
  });

  await etape("« Supprimer le document … » ouvre la confirmation « Supprimer ce document ? »", async () => {
    await page.getByRole("button", { name: `Supprimer le document ${titre}` }).click();
    const dialogue = page.getByRole("dialog", { name: "Supprimer ce document ?" });
    await expect(dialogue).toBeVisible();
    await expect(dialogue).toContainText(titre);
    await expect(dialogue).toContainText("Cette action est définitive");
  });

  await etape("« Annuler » ferme la confirmation et ne supprime rien (même après rechargement)", async () => {
    const dialogue = page.getByRole("dialog", { name: "Supprimer ce document ?" });
    await dialogue.getByRole("button", { name: "Annuler" }).click();
    await expect(dialogue).toBeHidden();
    await expect(page.getByRole("row").filter({ hasText: titre })).toHaveCount(1);
    await page.reload();
    await expect(page.getByRole("row").filter({ hasText: titre })).toHaveCount(1);
  });

  await etape("« Supprimer définitivement » supprime le document : la liste revient à l'état vide", async () => {
    await page.getByRole("button", { name: `Supprimer le document ${titre}` }).click();
    const dialogue = page.getByRole("dialog", { name: "Supprimer ce document ?" });
    await dialogue.getByRole("button", { name: "Supprimer définitivement" }).click();
    await expect(dialogue).toBeHidden();
    await expect(page.getByRole("heading", { name: "Aucun document" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Écrire un premier contenu" })).toBeVisible();
  });

  await etape("après rechargement, le document n'existe plus (liste vide)", async () => {
    await page.reload();
    await expect(page.getByRole("heading", { name: "Aucun document" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: titre })).toHaveCount(0);
  });
});
