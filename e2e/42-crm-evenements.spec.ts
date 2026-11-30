import type { Locator, Page } from "@playwright/test";
import { attendreToast, etape, expect, test, uniq } from "./support";

/**
 * CRM + événements, de bout en bout par l'interface : prospects (création, recherche, fiche, import CSV, suppression),
 * produits, campagnes, événements (création, invités, envoi explicité sans compte, RSVP public, clôture, suppression).
 * Aucun envoi réel : l'écran d'envoi est seulement ouvert pour vérifier qu'il explique l'absence de compte expéditeur.
 * Les tests sont enchaînés (état partagé) : une seule base e2e, un seul worker.
 */
test.describe.configure({ mode: "serial" });

const suffixe = uniq("crm").replace(/[^a-z0-9]/gi, "");
const prospect = { prenom: "Awa", nom: `Kone${suffixe}`, email: `awa.${suffixe}@exemple.com`, entreprise: `Immo ${suffixe}`, ville: "Abidjan" };
const nomComplet = `${prospect.prenom} ${prospect.nom}`;
const produit = { nom: `ImmoTopia ${suffixe}`, accroche: "Gestion immobilière moderne" };
const produitASupprimer = `Offre jetable ${suffixe}`;
const campagne = { nom: `Tournée ${suffixe}`, objectif: "50 prospects qualifiés" };
const campagneASupprimer = `Campagne jetable ${suffixe}`;
const evenement = { titre: `Présentation ${suffixe}`, lieu: "Hôtel Ivoire - salle Akwaba" };

let contactId = "";
let eventId = "";
let rsvpPath = "";

/** Exactement un h1, et c'est le titre attendu. */
async function verifierUnSeulH1(page: Page, titre: string | RegExp) {
  const h1 = page.getByRole("heading", { level: 1 });
  await expect(h1).toHaveCount(1);
  await expect(h1).toHaveText(titre);
}

function dialogue(page: Page, nom: string | RegExp): Locator {
  return page.getByRole("dialog", { name: nom });
}

async function listeApi<T = unknown>(page: Page, url: string, cle: string): Promise<T[]> {
  const res = await page.request.get(url);
  expect(res.status(), `GET ${url}`).toBe(200);
  return ((await res.json()) as Record<string, T[]>)[cle] ?? [];
}

function carteProduit(page: Page, nom: string): Locator {
  return page.getByRole("heading", { name: nom, level: 3 }).locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
}

test("états vides compréhensibles, titres uniques, navigation CRM", async ({ page }) => {
  await etape("vue d'ensemble : un seul h1, onglets de navigation, chiffres", async () => {
    await page.goto("/crm");
    await verifierUnSeulH1(page, "CRM & Gestion des Événements");
    const nav = page.getByRole("navigation", { name: "Navigation CRM" });
    for (const onglet of ["Vue d'ensemble", "Demandes des sites", "Prospects", "Produits & Services", "Événements", "Campagnes"]) {
      await expect(nav.getByRole("link", { name: onglet })).toBeVisible();
    }
    await expect(nav.getByRole("link", { name: "Vue d'ensemble" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByText("Total prospects")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Entonnoir des prospects" })).toBeVisible();
  });

  await etape("demandes des sites : état vide ou liste, filtres nommés, mode recette signalé", async () => {
    await page.goto("/crm/demandes");
    await verifierUnSeulH1(page, "Demandes des sites");
    await expect(page.getByLabel("Demandes affichées")).toBeVisible();
    const res = await page.request.get("/api/crm/site-forms?mode=real&page=1");
    expect(res.status()).toBe(200);
    const { total } = (await res.json()) as { total: number };
    if (total === 0) {
      await expect(page.getByText("Aucune demande dans cette sélection.")).toBeVisible();
      await expect(page.getByText("0 demandes réelle(s)")).toBeVisible();
    }
    await page.getByLabel("Demandes affichées").selectOption("test");
    // Master annonce aussi le compteur dans un role="status" : on vise le message de recette par son texte.
    await expect(page.getByRole("status").filter({ hasText: "Recette : ces demandes de test sont séparées des demandes réelles" })).toBeVisible();
    await expect(page).toHaveURL(/mode=test/);
  });

  await etape("prospects : une recherche sans résultat explique et propose d'agir", async () => {
    await page.goto("/crm/contacts");
    await verifierUnSeulH1(page, "Prospects & Contacts");
    await page.getByLabel("Rechercher un prospect").fill(`introuvable-${suffixe}`);
    await page.getByRole("button", { name: "Rechercher", exact: true }).click();
    await expect(page).toHaveURL(/q=introuvable/);
    await expect(page.getByText("Aucun prospect ne correspond à ces critères.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ajouter un prospect" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Réinitialiser les filtres" })).toBeVisible();
    await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
    await expect(page).toHaveURL(/\/crm\/contacts$/);
    await expect(page.getByLabel("Rechercher un prospect")).toHaveValue("");
  });

  await etape("produits : état vide explicite quand il n'y a rien", async () => {
    await page.goto("/crm/products");
    await verifierUnSeulH1(page, "Catalogue Produits & Services");
    const produits = await listeApi(page, "/api/products", "products");
    if (produits.length === 0) {
      await expect(page.getByText("Aucun produit ou service créé pour le moment.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Créer mon premier produit" })).toBeVisible();
    }
    await expect(page.getByRole("status").filter({ hasText: /^\d+ produits? ou services?$/ })).toHaveText(
      produits.length > 1 ? `${produits.length} produits ou services` : `${produits.length} produit ou service`,
    );
  });

  await etape("campagnes : état vide explicite quand il n'y a rien", async () => {
    await page.goto("/events/campaigns");
    await verifierUnSeulH1(page, "Campagnes d'Événements");
    const campagnes = await listeApi(page, "/api/campaigns", "campaigns");
    if (campagnes.length === 0) {
      await expect(page.getByText("Aucune campagne créée pour le moment.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Créer une première campagne" })).toBeVisible();
    }
  });

  await etape("événements : état vide explicite, et sans produit la création renvoie vers le catalogue", async () => {
    await page.goto("/events");
    await verifierUnSeulH1(page, "Événements & Présentations");
    const evenements = await listeApi(page, "/api/events", "events");
    if (evenements.length === 0) {
      // Sans filtre, master distingue « rien du tout » de « rien pour ces filtres ».
      await expect(page.getByText("Aucun événement pour l'instant.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Créer un événement" })).toBeVisible();
    }
    const produits = await listeApi(page, "/api/products", "products");
    if (produits.length === 0) {
      await page.getByRole("button", { name: "Nouvel événement" }).click();
      const dlg = dialogue(page, "Nouvel événement");
      await expect(dlg.getByText("Aucun produit pour l'instant")).toBeVisible();
      await expect(dlg.getByRole("link", { name: "crée-en un d'abord" })).toHaveAttribute("href", "/crm/products");
      await expect(dlg.getByRole("button", { name: "Créer l'événement" })).toBeDisabled();
      await dlg.getByRole("button", { name: "Annuler" }).click();
      await expect(dlg).toBeHidden();
    }
  });

  await etape("pages introuvables : message clair avec un h1 et un lien de retour", async () => {
    await page.goto("/crm/contacts/inconnu-0000");
    await verifierUnSeulH1(page, "Prospect introuvable");
    await expect(page.getByText("Ce prospect est introuvable ou a été supprimé.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Retour aux prospects" })).toBeVisible();
    await page.goto("/events/inconnu-0000");
    await verifierUnSeulH1(page, "Événement introuvable");
    await expect(page.getByRole("link", { name: "Retour aux événements" })).toBeVisible();
  });
});

test("produits : créer (validation), modifier, archiver, supprimer, persistance", async ({ page }) => {
  await page.goto("/crm/products");

  await etape("un nom vide (ou fait d'espaces) est refusé avec un message sur le champ, rien n'est créé", async () => {
    // Master : le bouton reste actif et la validation explique l'erreur sur le champ (au lieu d'un bouton grisé muet).
    const avant = (await listeApi(page, "/api/products?archived=1", "products")).length;
    await page.getByRole("button", { name: "Nouveau produit / service" }).click();
    const dlg = dialogue(page, "Nouveau produit ou service");
    const creer = dlg.getByRole("button", { name: "Créer le produit" });
    const nom = dlg.getByLabel("Nom *");
    const erreur = dlg.getByRole("alert").filter({ hasText: "Le nom est obligatoire." });
    await creer.click();
    await expect(erreur).toBeVisible();
    await expect(nom).toHaveAttribute("aria-invalid", "true");
    await expect(nom).toBeFocused();
    await nom.fill("   ");
    await creer.click();
    await expect(erreur).toBeVisible();
    await expect(dlg).toBeVisible();
    expect((await listeApi(page, "/api/products?archived=1", "products")).length).toBe(avant);
    await nom.fill(produit.nom);
    await expect(creer).toBeEnabled();
    await dlg.getByLabel("Accroche").fill(produit.accroche);
    await dlg.getByLabel("Type").selectOption("PRODUCT");
    await dlg.getByLabel("Tarification indicative").fill("À partir de 20 000 FCFA / mois");
    await dlg.getByRole("button", { name: "Créer le produit" }).click();
    await attendreToast(page, "Produit ajouté");
    await expect(dlg).toBeHidden();
  });

  await etape("le produit apparaît dans le catalogue avec ses informations", async () => {
    const carte = carteProduit(page, produit.nom);
    await expect(carte).toBeVisible();
    await expect(carte.getByText(produit.accroche)).toBeVisible();
    await expect(carte.getByText("À partir de 20 000 FCFA / mois")).toBeVisible();
    await expect(carte.getByText("Produit", { exact: true })).toBeVisible();
  });

  await etape("modification : la tarification change et survit au rechargement", async () => {
    await carteProduit(page, produit.nom).getByRole("button", { name: "Modifier" }).click();
    const dlg = dialogue(page, "Modifier le produit ou service");
    await expect(dlg.getByLabel("Nom *")).toHaveValue(produit.nom);
    await dlg.getByLabel("Tarification indicative").fill("Dès 25 000 FCFA / mois");
    await dlg.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Produit mis à jour");
    await page.reload();
    await expect(carteProduit(page, produit.nom).getByText("Dès 25 000 FCFA / mois")).toBeVisible();
  });

  await etape("archiver masque le produit, l'option « archivés » le ré-affiche, désarchiver le restaure", async () => {
    await carteProduit(page, produit.nom).getByRole("button", { name: "Archiver" }).click();
    await attendreToast(page, "Produit archivé");
    await expect(page.getByRole("heading", { name: produit.nom, level: 3 })).toHaveCount(0);
    await page.getByLabel("Afficher les éléments archivés").check();
    const carte = carteProduit(page, produit.nom);
    await expect(carte.getByText("Archivé", { exact: true })).toBeVisible();
    await carte.getByRole("button", { name: "Désarchiver" }).click();
    await attendreToast(page, "Produit réactivé");
    await page.getByLabel("Afficher les éléments archivés").uncheck();
    await expect(page.getByRole("heading", { name: produit.nom, level: 3 })).toBeVisible();
  });

  await etape("suppression avec confirmation : annuler conserve, confirmer supprime", async () => {
    await page.getByRole("button", { name: "Nouveau produit / service" }).click();
    const creation = dialogue(page, "Nouveau produit ou service");
    await creation.getByLabel("Nom *").fill(produitASupprimer);
    await creation.getByRole("button", { name: "Créer le produit" }).click();
    await attendreToast(page, "Produit ajouté");

    await page.getByRole("button", { name: `Supprimer ${produitASupprimer}` }).click();
    const confirmation = dialogue(page, `Supprimer « ${produitASupprimer} » ?`);
    await expect(confirmation).toContainText("sera supprimé définitivement");
    await confirmation.getByRole("button", { name: "Annuler" }).click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByRole("heading", { name: produitASupprimer, level: 3 })).toBeVisible();

    await page.getByRole("button", { name: `Supprimer ${produitASupprimer}` }).click();
    await dialogue(page, `Supprimer « ${produitASupprimer} » ?`).getByRole("button", { name: "Supprimer", exact: true }).click();
    await attendreToast(page, "Produit supprimé");
    await expect(page.getByRole("heading", { name: produitASupprimer, level: 3 })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: produit.nom, level: 3 })).toBeVisible();
    await expect(page.getByRole("heading", { name: produitASupprimer, level: 3 })).toHaveCount(0);
  });
});

test("prospects : créer, rechercher, filtrer, fiche, modifier, journal, désinscription", async ({ page }) => {
  await page.goto("/crm/contacts");

  await etape("création : seul le prénom est obligatoire, son absence est expliquée sur le champ", async () => {
    await page.getByRole("button", { name: "Nouveau prospect" }).first().click();
    const dlg = dialogue(page, "Nouveau prospect");
    await expect(dlg.getByText("Seul le prénom est obligatoire.")).toBeVisible();
    // Master : le bouton reste actif ; l'envoi sans prénom affiche l'erreur sur le champ et y place le focus.
    const prenom = dlg.getByLabel("Prénom *");
    const erreur = dlg.getByRole("alert").filter({ hasText: "Le prénom est obligatoire." });
    await dlg.getByRole("button", { name: "Ajouter" }).click();
    await expect(erreur).toBeVisible();
    await expect(prenom).toHaveAttribute("aria-invalid", "true");
    await expect(prenom).toBeFocused();
    await expect(dlg).toBeVisible();
    await prenom.fill(prospect.prenom);
    await expect(erreur).toHaveCount(0);
    await expect(dlg.getByRole("button", { name: "Ajouter" })).toBeEnabled();
    await dlg.getByLabel("Nom", { exact: true }).fill(prospect.nom);
    await dlg.getByLabel("E-mail").fill(prospect.email);
    await dlg.getByLabel("Téléphone / WhatsApp").fill("+2250701020304");
    await dlg.getByLabel("Entreprise").fill(prospect.entreprise);
    await dlg.getByLabel("Ville").fill(prospect.ville);
    await dlg.getByLabel("Où l'avez-vous vu ?").fill("Salon de l'immobilier");
    await dlg.getByLabel("Étiquettes").fill("vip, promoteur");
    await dlg.getByLabel("Notes").fill("Rencontré au stand B12.");
    await dlg.getByRole("button", { name: "Ajouter" }).click();
    await attendreToast(page, "Prospect ajouté");
    await expect(dlg).toBeHidden();
  });

  await etape("une adresse e-mail invalide est refusée par le formulaire", async () => {
    await page.getByRole("button", { name: "Nouveau prospect" }).first().click();
    const dlg = dialogue(page, "Nouveau prospect");
    await dlg.getByLabel("Prénom *").fill("Test");
    await dlg.getByLabel("E-mail").fill("pas-un-email");
    await dlg.getByRole("button", { name: "Ajouter" }).click();
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("alert").filter({ hasText: "Adresse e-mail invalide (ex. nom@exemple.com)." })).toBeVisible();
    await expect(dlg.getByLabel("E-mail")).toHaveAttribute("aria-invalid", "true");
    const invalide = await dlg.getByLabel("E-mail").evaluate((el) => !(el as HTMLInputElement).validity.valid);
    expect(invalide).toBe(true);
    await dlg.getByRole("button", { name: "Annuler" }).click();
    await expect(dlg).toBeHidden();
  });

  await etape("le prospect est listé avec ses coordonnées, son statut et son origine", async () => {
    const lien = page.getByRole("link", { name: nomComplet, exact: true });
    await expect(lien).toBeVisible();
    const ligne = page.getByRole("row").filter({ has: lien });
    await expect(ligne).toContainText(prospect.email);
    await expect(ligne).toContainText(prospect.entreprise);
    await expect(ligne).toContainText("Nouveau");
    await expect(ligne).toContainText("Événement");
    await expect(ligne).toContainText("Salon de l'immobilier");
  });

  await etape("recherche par nom : seul le prospect correspondant reste, l'adresse est partageable", async () => {
    await page.getByLabel("Rechercher un prospect").fill(prospect.nom);
    await page.getByRole("button", { name: "Rechercher", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`q=${prospect.nom}`));
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toBeVisible();
    await expect(page.getByRole("row")).toHaveCount(2); // en-tête + 1 prospect
    await page.reload();
    await expect(page.getByLabel("Rechercher un prospect")).toHaveValue(prospect.nom);
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toBeVisible();
  });

  await etape("filtre par statut : « Qualifié » exclut le prospect « Nouveau »", async () => {
    await page.getByLabel("Filtrer par statut").selectOption("QUALIFIED");
    await expect(page).toHaveURL(/status=QUALIFIED/);
    await expect(page.getByText("Aucun prospect ne correspond à ces critères.")).toBeVisible();
    await page.getByLabel("Filtrer par statut").selectOption("NEW");
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Réinitialiser", exact: true }).click();
  });

  await etape("fiche prospect : un seul h1, coordonnées, notes, étiquettes", async () => {
    await page.getByLabel("Rechercher un prospect").fill(prospect.nom);
    await page.getByRole("button", { name: "Rechercher", exact: true }).click();
    await page.getByRole("link", { name: nomComplet, exact: true }).click();
    await expect(page).toHaveURL(/\/crm\/contacts\/[^/?]+$/);
    contactId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(contactId).not.toBe("");
    await verifierUnSeulH1(page, nomComplet);
    await expect(page.getByText(prospect.email)).toBeVisible();
    await expect(page.getByText("Rencontré au stand B12.")).toBeVisible();
    await expect(page.getByText("#vip")).toBeVisible();
    await expect(page.getByText("#promoteur")).toBeVisible();
    await expect(page.getByText("Ce prospect n'a encore été invité à aucun événement.")).toBeVisible();
    await expect(page.getByText("Aucune relance programmée.")).toBeVisible();
  });

  await etape("modification depuis la fiche : statut, relance, société — conservés au rechargement", async () => {
    await page.getByRole("button", { name: "Modifier", exact: true }).click();
    const dlg = dialogue(page, "Modifier le prospect");
    await expect(dlg.getByLabel("Prénom *")).toHaveValue(prospect.prenom);
    await dlg.getByLabel("Étape").selectOption("QUALIFIED");
    await dlg.getByLabel("Entreprise").fill(`${prospect.entreprise} Group`);
    await dlg.getByLabel("Prochaine relance").fill("Rappeler pour la démo");
    await dlg.getByLabel("Le", { exact: true }).fill("2027-02-01");
    await dlg.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Prospect mis à jour");
    await expect(dlg).toBeHidden();
    await page.reload();
    await verifierUnSeulH1(page, nomComplet);
    await expect(page.getByText("Qualifié", { exact: true })).toBeVisible();
    await expect(page.getByText(`${prospect.entreprise} Group`)).toBeVisible();
    await expect(page.getByText("Rappeler pour la démo")).toBeVisible();
    await expect(page.getByText("Aucune relance programmée.")).toHaveCount(0);
  });

  await etape("journal d'activité : noter une interaction, vide refusé, visible au rechargement", async () => {
    await page.getByRole("button", { name: "Noter une interaction" }).click();
    const dlg = dialogue(page, "Consigner une interaction");
    await expect(dlg.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await dlg.getByLabel("Type d'interaction").selectOption({ index: 1 });
    await dlg.getByLabel("Résumé de l'échange").fill("Appel : veut une démo en mars.");
    await dlg.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Activité enregistrée");
    await page.reload();
    await expect(page.getByText("Appel : veut une démo en mars.")).toBeVisible();
  });

  await etape("désinscription puis réabonnement, état conservé", async () => {
    await page.getByRole("button", { name: "Désinscrire ce prospect des invitations" }).click();
    await attendreToast(page, "Prospect désinscrit des invitations");
    await expect(page.getByText("Statut communication : Désinscrit")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Statut communication : Désinscrit")).toBeVisible();
    await page.getByRole("button", { name: "Réabonner ce prospect aux invitations" }).click();
    await attendreToast(page, "Prospect réabonné aux communications");
    await expect(page.getByText("Statut communication : Autorisé")).toBeVisible();
  });

  await etape("le filtre « Qualifié » retrouve maintenant le prospect, via l'entonnoir de la vue d'ensemble", async () => {
    await page.goto("/crm");
    // Master nomme chaque case de l'entonnoir « <statut> : <n> prospect(s) ».
    await page.getByRole("link", { name: /^Qualifié : [1-9]\d* prospects?$/ }).click();
    await expect(page).toHaveURL(/status=QUALIFIED/);
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toBeVisible();
  });
});

test("import CSV : aperçu, ligne invalide signalée, doublons évités, suppression confirmée", async ({ page }) => {
  const importe = { prenom: "Fatou", nom: `Diallo${suffixe}`, email: `fatou.${suffixe}@exemple.com` };
  const csv = [
    "Prénom;Nom;Email;Téléphone;Société;Ville",
    `${importe.prenom};${importe.nom};${importe.email};0701020304;Immo SA;Abidjan`,
    "Ligne;Invalide;pas-un-mail;;;",
  ].join("\n");

  await page.goto("/crm/contacts");

  await etape("le dialogue d'import s'ouvre, l'import est inactif sans contenu", async () => {
    await page.getByRole("button", { name: "Importer CSV" }).click();
    const dlg = dialogue(page, "Importer des prospects (CSV)");
    await expect(dlg.getByRole("button", { name: "Importer" })).toBeDisabled();
    await expect(dlg.getByRole("button", { name: "Télécharger le modèle" })).toBeVisible();
    await dlg.getByLabel("Fichier CSV ou texte copié/collé", { exact: true }).setInputFiles({ name: "prospects.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf-8") });
    await expect(dlg.getByText("Fichier chargé : prospects.csv")).toBeVisible();
    await expect(dlg.getByText("Aperçu avant import :")).toBeVisible();
    await expect(dlg.getByText("1 contact(s) prêt(s)")).toBeVisible();
    await expect(dlg.getByRole("table", { name: "Aperçu des premiers contacts" })).toContainText(importe.email);
    await expect(dlg.getByText(/Ligne 3 : adresse invalide/)).toBeVisible();
    await expect(dlg.getByLabel("Contenu CSV à importer")).toHaveValue(csv);
    await dlg.getByLabel("Source").selectOption("IMPORT");
    await dlg.getByLabel("Où les avez-vous vus ?").fill("Salon import");
    await dlg.getByLabel("Étiquettes à ajouter").fill("salon");
    await dlg.getByRole("button", { name: "Importer (1)" }).click();
    await attendreToast(page, "1 contact(s) importé(s), 0 doublon(s) évité(s)");
    // Master : le dialogue affiche le bilan de l'import et se ferme par « Terminer ».
    const bilan = dialogue(page, "Import terminé");
    await expect(bilan.getByRole("status")).toContainText("1 prospect(s) créé(s)");
    await expect(bilan.getByRole("status")).toContainText("0 doublon(s) ignoré(s)");
    await bilan.getByRole("button", { name: "Terminer" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await etape("le contact importé est listé avec la source et l'étiquette ajoutées", async () => {
    await page.getByLabel("Rechercher un prospect").fill(importe.nom);
    await page.getByRole("button", { name: "Rechercher", exact: true }).click();
    const lien = page.getByRole("link", { name: `${importe.prenom} ${importe.nom}` });
    await expect(lien).toBeVisible();
    await expect(page.getByRole("row").filter({ has: lien })).toContainText("Import");
    await expect(page.getByRole("row")).toHaveCount(2);
  });

  await etape("réimporter le même fichier ne crée aucun doublon", async () => {
    await page.getByRole("button", { name: "Importer CSV" }).click();
    const dlg = dialogue(page, "Importer des prospects (CSV)");
    await dlg.getByLabel("Contenu CSV à importer").fill(csv);
    await expect(dlg.getByText("1 contact(s) prêt(s)")).toBeVisible();
    await dlg.getByRole("button", { name: "Importer (1)" }).click();
    await attendreToast(page, "0 contact(s) importé(s), 1 doublon(s) évité(s)");
    const bilan = dialogue(page, "Import terminé");
    await expect(bilan.getByRole("status")).toContainText("0 prospect(s) créé(s)");
    await expect(bilan.getByRole("status")).toContainText("1 doublon(s) ignoré(s)");
    await bilan.getByRole("button", { name: "Terminer" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("row")).toHaveCount(2);
  });

  await etape("un texte sans contact exploitable laisse l'import inactif", async () => {
    await page.getByRole("button", { name: "Importer CSV" }).click();
    const dlg = dialogue(page, "Importer des prospects (CSV)");
    await dlg.getByLabel("Contenu CSV à importer").fill("Prénom;Email\nX;pas-un-mail");
    await expect(dlg.getByText("0 contact(s) prêt(s)")).toBeVisible();
    await expect(dlg.getByText("Aucun contact valide détecté.", { exact: false })).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Importer" })).toBeDisabled();
    await dlg.getByRole("button", { name: "Annuler" }).click();
    await expect(dlg).toBeHidden();
  });

  await etape("suppression depuis la fiche : annuler conserve, confirmer supprime pour de bon", async () => {
    await page.getByRole("link", { name: `${importe.prenom} ${importe.nom}` }).click();
    const id = new URL(page.url()).pathname.split("/").pop() ?? "";
    await page.getByRole("button", { name: "Supprimer ce prospect définitivement" }).click();
    const confirmation = dialogue(page, "Supprimer ce prospect ?");
    await expect(confirmation).toContainText("seront effacées");
    await confirmation.getByRole("button", { name: "Annuler" }).click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${importe.prenom} ${importe.nom}`);

    await page.getByRole("button", { name: "Supprimer ce prospect définitivement" }).click();
    await dialogue(page, "Supprimer ce prospect ?").getByRole("button", { name: "Supprimer définitivement" }).click();
    await attendreToast(page, "Prospect supprimé définitivement");
    await expect(page).toHaveURL(/\/crm\/contacts$/);

    await page.getByLabel("Rechercher un prospect").fill(importe.nom);
    await page.getByRole("button", { name: "Rechercher", exact: true }).click();
    await expect(page.getByText("Aucun prospect ne correspond à ces critères.")).toBeVisible();
    const res = await page.request.get(`/api/crm/contacts/${id}`);
    expect(res.status()).toBe(404);
  });
});

test("campagnes : créer, modifier, supprimer avec confirmation", async ({ page }) => {
  await page.goto("/events/campaigns");

  await etape("création : le nom est obligatoire, la campagne apparaît avec son produit", async () => {
    await page.getByRole("button", { name: "Nouvelle campagne" }).click();
    const dlg = dialogue(page, "Nouvelle campagne");
    // Master : l'envoi sans nom est refusé avec un message sur le champ (bouton actif), sans rien créer.
    const avant = (await listeApi(page, "/api/campaigns", "campaigns")).length;
    await dlg.getByRole("button", { name: "Créer la campagne" }).click();
    await expect(dlg.getByRole("alert").filter({ hasText: "Le nom de la campagne est obligatoire." })).toBeVisible();
    await expect(dlg.getByLabel("Nom de la campagne *")).toHaveAttribute("aria-invalid", "true");
    await expect(dlg.getByLabel("Nom de la campagne *")).toBeFocused();
    expect((await listeApi(page, "/api/campaigns", "campaigns")).length).toBe(avant);
    await dlg.getByLabel("Nom de la campagne *").fill(campagne.nom);
    await dlg.getByLabel("Produit ou service associé").selectOption({ label: produit.nom });
    await dlg.getByLabel("Statut").selectOption("ACTIVE");
    await dlg.getByLabel("Date de début").fill("2027-03-01");
    await dlg.getByLabel("Date de fin").fill("2027-03-31");
    await dlg.getByLabel("Objectif").fill(campagne.objectif);
    await dlg.getByRole("button", { name: "Créer la campagne" }).click();
    await attendreToast(page, "Campagne créée");
    await expect(dlg).toBeHidden();
    const titre = page.getByRole("heading", { name: campagne.nom, level: 3 });
    await expect(titre).toBeVisible();
    await expect(page.getByText(campagne.objectif)).toBeVisible();
  });

  await etape("modification : l'objectif change et persiste au rechargement", async () => {
    const carte = page.getByRole("heading", { name: campagne.nom, level: 3 }).locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
    await carte.getByRole("button", { name: "Modifier" }).click();
    const dlg = dialogue(page, "Modifier la campagne");
    await expect(dlg.getByLabel("Nom de la campagne *")).toHaveValue(campagne.nom);
    await dlg.getByLabel("Objectif").fill("80 prospects qualifiés");
    await dlg.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Campagne mise à jour");
    await page.reload();
    await expect(page.getByText("80 prospects qualifiés")).toBeVisible();
  });

  await etape("suppression d'une campagne jetable : annuler conserve, confirmer supprime", async () => {
    await page.getByRole("button", { name: "Nouvelle campagne" }).click();
    const creation = dialogue(page, "Nouvelle campagne");
    await creation.getByLabel("Nom de la campagne *").fill(campagneASupprimer);
    await creation.getByRole("button", { name: "Créer la campagne" }).click();
    await attendreToast(page, "Campagne créée");

    await page.getByRole("button", { name: `Supprimer la campagne ${campagneASupprimer}` }).click();
    const confirmation = dialogue(page, `Supprimer la campagne « ${campagneASupprimer} » ?`);
    await expect(confirmation).toContainText("seront conservés comme événements individuels");
    await confirmation.getByRole("button", { name: "Annuler" }).click();
    await expect(page.getByRole("heading", { name: campagneASupprimer, level: 3 })).toBeVisible();

    await page.getByRole("button", { name: `Supprimer la campagne ${campagneASupprimer}` }).click();
    await dialogue(page, `Supprimer la campagne « ${campagneASupprimer} » ?`).getByRole("button", { name: "Supprimer", exact: true }).click();
    await attendreToast(page, "Campagne supprimée");
    await expect(page.getByRole("heading", { name: campagneASupprimer, level: 3 })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: campagne.nom, level: 3 })).toBeVisible();
  });
});

test("événements : créer (validation), liste, modifier, invités, envoi expliqué, filtre campagne", async ({ page }) => {
  await page.goto("/events");

  await etape("création : champs requis bloquent la soumission, date obligatoire signalée par le navigateur", async () => {
    await page.getByRole("button", { name: "Nouvel événement" }).click();
    const dlg = dialogue(page, "Nouvel événement");
    await expect(dlg.getByRole("button", { name: "Créer l'événement" })).toBeDisabled();
    await dlg.getByLabel("Titre *").fill(evenement.titre);
    await expect(dlg.getByRole("button", { name: "Créer l'événement" })).toBeDisabled(); // lieu manquant
    await dlg.getByLabel("Lieu *").fill(evenement.lieu);
    await dlg.getByLabel("Produit ou service présenté *").selectOption({ label: produit.nom });
    await expect(dlg.getByRole("button", { name: "Créer l'événement" })).toBeEnabled();

    await dlg.getByRole("button", { name: "Créer l'événement" }).click();
    await expect(dlg).toBeVisible(); // pas de début : refusé sans rien créer
    expect(await dlg.getByLabel("Début *").evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);

    await dlg.getByLabel("Début *").fill("2027-03-15T10:00");
    await dlg.getByLabel("Fin").fill("2027-03-15T12:00");
    await dlg.getByLabel("Ville").fill("Abidjan");
    await dlg.getByLabel("Campagne").selectOption({ label: campagne.nom });
    await dlg.getByLabel("Places").fill("40");
    await dlg.getByLabel("À qui s'adresse l'événement ?").fill("Promoteurs d'Abidjan");
    await dlg.getByLabel("Description").fill("Programme : démonstration et questions.");
    await dlg.getByRole("button", { name: "Créer l'événement" }).click();
    await attendreToast(page, "Événement créé");
    await expect(dlg).toBeHidden();
  });

  await etape("l'événement est listé avec produit, campagne, lieu, cible et compteurs à zéro", async () => {
    const titre = page.getByRole("heading", { name: evenement.titre, level: 3 });
    await expect(titre).toBeVisible();
    const carte = page.getByRole("link").filter({ has: titre });
    await expect(carte).toContainText(produit.nom);
    await expect(carte).toContainText(`Campagne : ${campagne.nom}`);
    await expect(carte).toContainText(evenement.lieu);
    await expect(carte).toContainText("Cible : Promoteurs d'Abidjan");
    await expect(carte).toContainText("0 invités");
    await expect(carte).toContainText("Capacité : 40");
    await expect(carte).toContainText("Brouillon");
  });

  await etape("fiche événement : un seul h1, résumé, liste d'invités vide expliquée", async () => {
    await page.getByRole("heading", { name: evenement.titre, level: 3 }).click();
    await expect(page).toHaveURL(/\/events\/[^/?]+$/);
    eventId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(eventId).not.toBe("");
    await verifierUnSeulH1(page, evenement.titre);
    await expect(page.getByText(produit.nom).first()).toBeVisible();
    await expect(page.getByText("Liste des invités (0)")).toBeVisible();
    await expect(page.getByText("Aucun invité sur la liste pour cet événement.")).toBeVisible();
    await expect(page.getByText("Sur 40 places")).toBeVisible();
  });

  await etape("modification : lieu et capacité changent et persistent au rechargement", async () => {
    await page.getByRole("button", { name: "Modifier", exact: true }).click();
    const dlg = dialogue(page, "Modifier l'événement");
    await expect(dlg.getByLabel("Titre *")).toHaveValue(evenement.titre);
    await dlg.getByLabel("Lieu *").fill("Sofitel Abidjan Hôtel Ivoire");
    await dlg.getByLabel("Places").fill("50");
    await dlg.getByLabel("État").selectOption("OPEN");
    await dlg.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Événement mis à jour");
    await page.reload();
    await verifierUnSeulH1(page, evenement.titre);
    await expect(page.getByText("Sofitel Abidjan Hôtel Ivoire").first()).toBeVisible();
    await expect(page.getByText("Sur 50 places")).toBeVisible();
  });

  await etape("ajouter des invités : le bouton reste inactif sans choix, le test de ciblage compte les prospects", async () => {
    await page.getByRole("button", { name: "Ajouter des cibles" }).click();
    const dlg = dialogue(page, "Ajouter des invités ciblés");
    await expect(dlg.getByRole("button", { name: "Ajouter à l'événement" })).toBeDisabled();
    await dlg.getByLabel("Ville", { exact: true }).fill(prospect.ville);
    await dlg.getByRole("button", { name: "Tester le ciblage" }).click();
    await expect(dlg.getByText(/prospect\(s\) correspondent/)).toBeVisible();
    await dlg.getByLabel("Ville", { exact: true }).fill("");
    await dlg.getByRole("checkbox", { name: new RegExp(nomComplet) }).check();
    await expect(dlg.getByRole("button", { name: "Ajouter à l'événement" })).toBeEnabled();
    await dlg.getByRole("button", { name: "Ajouter à l'événement" }).click();
    await attendreToast(page, "1 invité(s) ajouté(s), 0 déjà présent(s)");
    await expect(dlg).toBeHidden();
  });

  await etape("l'invité apparaît avec son lien individuel ; le ré-ajouter ne crée pas de doublon", async () => {
    await expect(page.getByText("Liste des invités (1)")).toBeVisible();
    const ligne = page.getByRole("row").filter({ has: page.getByRole("link", { name: nomComplet, exact: true }) });
    await expect(ligne).toContainText(prospect.email);
    await expect(ligne).toContainText("Ciblé");
    const copier = ligne.getByRole("button", { name: `Copier le lien de réponse de ${nomComplet}`, exact: true });
    await expect(copier).toBeVisible();
    await expect(copier).toHaveText("Copier lien");
    const ouvrir = ligne.getByRole("link", { name: `Ouvrir la page de réponse de ${nomComplet} (nouvel onglet)`, exact: true });
    await expect(ouvrir).toHaveAttribute("href", /\/rsvp\/.+/);
    await expect(ouvrir).toHaveAttribute("target", "_blank");

    await page.getByRole("button", { name: "Ajouter des cibles" }).click();
    const dlg = dialogue(page, "Ajouter des invités ciblés");
    await dlg.getByRole("checkbox", { name: new RegExp(nomComplet) }).check();
    await dlg.getByRole("button", { name: "Ajouter à l'événement" }).click();
    await attendreToast(page, "0 invité(s) ajouté(s), 1 déjà présent(s)");
    await expect(page.getByText("Liste des invités (1)")).toBeVisible();
  });

  await etape("envoi : l'absence de compte expéditeur est expliquée et aucun envoi n'est possible", async () => {
    await page.getByRole("button", { name: "Envoyer invitations / messages" }).click();
    const dlg = dialogue(page, /Envoyer un message/);
    await expect(dlg.getByText("Aucun compte e-mail configuré dans Mission Control.")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Lancer l'envoi" })).toBeDisabled();
    // Apostrophe typographique (U+2019) dans le libellé de master.
    await expect(dlg.getByRole("button", { name: "M’envoyer un test", exact: true })).toBeDisabled();
    await expect(dlg.getByLabel("Objet du message")).not.toHaveValue("");
    await dlg.locator("form").getByRole("button", { name: "Fermer" }).click();
    await expect(dlg).toBeHidden();
  });

  await etape("invités : recherche, filtre par état et message quand rien ne correspond", async () => {
    const recherche = page.getByLabel("Chercher un invité par nom, e-mail ou entreprise", { exact: true });
    const rien = page.getByRole("status").filter({ hasText: "Aucun invité ne correspond à votre recherche ou à ce filtre." });
    await recherche.fill(prospect.nom);
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toBeVisible();
    await expect(rien).toHaveCount(0);
    await recherche.fill(`zzz-${suffixe}`);
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toHaveCount(0);
    await expect(rien).toBeVisible();
    await recherche.fill("");
    await page.getByLabel("Filtrer les invités par état").selectOption("ATTENDED");
    await expect(rien).toBeVisible();
    await page.getByLabel("Filtrer les invités par état").selectOption("");
    await expect(page.getByRole("link", { name: nomComplet, exact: true })).toBeVisible();
  });

  await etape("les actions rapides changent le statut de l'invité (confirmer, pointer présent) de façon durable", async () => {
    const ligne = () => page.getByRole("row").filter({ has: page.getByRole("link", { name: nomComplet, exact: true }) });
    await ligne().getByRole("button", { name: "Confirmer" }).click();
    // 1er appel de la route PATCH …/guests/[guestId] : `next dev` la compile à la demande (plus de 15 s observées
    // sous charge), d'où un délai plus large pour ce seul premier toast.
    await attendreToast(page, "Statut mis à jour : Confirmé", 60_000);
    await expect(ligne()).toContainText("Confirmé");
    await ligne().getByRole("button", { name: "Pointer présent" }).click();
    await attendreToast(page, "Statut mis à jour : Présent");
    await page.reload();
    await expect(ligne()).toContainText("Présent");
    await ligne().getByRole("button", { name: "Confirmer" }).click();
    await attendreToast(page, "Statut mis à jour : Confirmé");
  });

  await etape("la fiche du prospect liste sa participation à l'événement", async () => {
    await page.goto(`/crm/contacts/${contactId}`);
    await expect(page.getByText("Participations aux événements (1)")).toBeVisible();
    await expect(page.getByRole("link", { name: evenement.titre })).toBeVisible();
  });

  await etape("depuis la campagne, « Voir les événements » filtre la liste sur cette campagne", async () => {
    await page.goto("/events/campaigns");
    const carte = page.getByRole("heading", { name: campagne.nom, level: 3 }).locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
    await expect(carte).toContainText("1");
    await carte.getByRole("link", { name: "Voir les événements" }).click();
    await expect(page).toHaveURL(/\/events\?campaignId=/);
    const idCampagne = new URL(page.url()).searchParams.get("campaignId");
    expect(idCampagne).toBeTruthy();
    // L'option choisie est bien CETTE campagne (et pas seulement « une valeur non vide »).
    const filtre = page.getByLabel("Campagne", { exact: true });
    await expect(filtre).toHaveValue(idCampagne!);
    await expect(filtre.locator("option:checked")).toHaveText(campagne.nom);
    await expect(page.getByRole("heading", { name: evenement.titre, level: 3 })).toBeVisible();
    await expect(page.getByText("La campagne demandée est introuvable", { exact: false })).toHaveCount(0);
  });

  await etape("campagne inconnue dans l'adresse : filtre remis à « Toutes les campagnes », message explicite, liste non vide", async () => {
    await page.goto(`/events?campaignId=inconnue-${suffixe}`);
    await expect(page.getByRole("status").filter({ hasText: "La campagne demandée est introuvable" })).toBeVisible();
    await expect(page.getByLabel("Campagne", { exact: true })).toHaveValue("");
    await expect(page.getByLabel("Campagne", { exact: true }).locator("option:checked")).toHaveText("Toutes les campagnes");
    await expect(page.getByRole("heading", { name: evenement.titre, level: 3 })).toBeVisible();
  });

  await etape("la vue d'ensemble CRM montre l'événement à venir et le prospect", async () => {
    await page.goto("/crm");
    await expect(page.getByRole("heading", { name: evenement.titre, level: 3 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Prochaines relances" })).toBeVisible();
    // La relance du prospect est au 01/02/2027 : pas encore due, donc absente des relances mais présente dans le journal.
    await expect(page.getByText("Appel : veut une démo en mars.")).toBeVisible();
  });
});

test("RSVP public : lien invalide, réponses de l'invité, persistance, désinscription, événement clos", async ({ page, request }) => {
  await etape("jeton inconnu : message « lien introuvable » compréhensible, un seul h1", async () => {
    await page.goto("/rsvp/jeton-bidon-0000");
    await verifierUnSeulH1(page, "Ce lien ne fonctionne pas");
    // Un seul repère « main » par page (celui de la coquille) : le message et la raison donnée par le serveur y sont.
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Vérifiez que vous avez copié l'adresse en entier.");
    await expect(page.getByRole("main")).toContainText(/introuvable|pas valide|invalide/i);
  });

  await etape("le jeton de l'invité est lisible via l'API de l'événement", async () => {
    const res = await request.get(`/api/events/${eventId}`);
    expect(res.status()).toBe(200);
    const detail = (await res.json()) as { guests: { rsvpUrl: string; contactId: string }[] };
    expect(detail.guests).toHaveLength(1);
    rsvpPath = new URL(detail.guests[0].rsvpUrl).pathname;
    expect(rsvpPath).toMatch(/^\/rsvp\/.+/);
  });

  await etape("page d'invitation : titre, produit, lieu, question posée au prénom", async () => {
    await page.goto(rsvpPath);
    await verifierUnSeulH1(page, evenement.titre);
    await expect(page.getByText(`Bonjour ${prospect.prenom}, serez-vous présent(e) ?`)).toBeVisible();
    await expect(page.getByText("Sofitel Abidjan Hôtel Ivoire")).toBeVisible();
    await expect(page.getByText("Programme : démonstration et questions.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Oui, je viens" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Peut-être" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Je ne peux pas" })).toBeEnabled();
  });

  await etape("« Oui » avec un accompagnant : confirmation, pass d'entrée et agenda proposés", async () => {
    await page.getByLabel("Serez-vous accompagné(e) ?").selectOption("1");
    await page.getByRole("button", { name: "Oui, je viens" }).click();
    await attendreToast(page, "Votre présence est confirmée");
    const reponses = page.getByRole("group", { name: "Votre réponse" });
    await expect(page.getByText("Réponse enregistrée : Vous venez (+1)")).toBeVisible();
    await expect(reponses.getByRole("button", { name: "Oui, je viens" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("img", { name: "Code QR de votre pass d'entrée" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ajouter à mon agenda" })).toHaveAttribute("href", /\/api\/rsvp\/.+\/ics$/);
  });

  await etape("la réponse est conservée au rechargement, puis modifiable (« Peut-être »)", async () => {
    await page.reload();
    await expect(page.getByText("Réponse enregistrée : Vous venez (+1)")).toBeVisible();
    await expect(page.getByLabel("Serez-vous accompagné(e) ?")).toHaveValue("1");
    await page.getByRole("button", { name: "Peut-être" }).click();
    await attendreToast(page, "Réponse enregistrée");
    await expect(page.getByText("Réponse enregistrée : Peut-être")).toBeVisible();
    await expect(page.getByRole("button", { name: "Peut-être" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("img", { name: "Code QR de votre pass d'entrée" })).toHaveCount(0);
  });

  await etape("côté équipe : la fiche événement reflète la réponse et l'accompagnant", async () => {
    await page.goto(`/events/${eventId}`);
    const ligne = page.getByRole("row").filter({ has: page.getByRole("link", { name: nomComplet, exact: true }) });
    await expect(ligne).toContainText("Peut-être");
    await expect(ligne).toContainText("+1");
  });

  await etape("désinscription depuis le lien : confirmation demandée puis état visible partout", async () => {
    await page.goto(rsvpPath);
    // Master : la confirmation passe par une boîte de dialogue de la page (plus de window.confirm).
    await page.getByRole("button", { name: "Ne plus recevoir d'invitations" }).click();
    const confirmation = dialogue(page, "Ne plus recevoir d'invitations ?");
    await expect(confirmation).toContainText("Vous ne recevrez plus d'invitations pour nos événements.");
    await confirmation.getByRole("button", { name: "Annuler" }).click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByText("Vous êtes désinscrit(e) des futures invitations.")).toHaveCount(0);
    await page.getByRole("button", { name: "Ne plus recevoir d'invitations" }).click();
    await dialogue(page, "Ne plus recevoir d'invitations ?").getByRole("button", { name: "Me désinscrire" }).click();
    await attendreToast(page, "Vous avez été désinscrit des futures invitations.");
    await expect(page.getByText("Vous êtes désinscrit(e) des futures invitations.")).toBeVisible();
    await page.goto(`/crm/contacts/${contactId}`);
    await expect(page.getByText("Statut communication : Désinscrit")).toBeVisible();
    await page.getByRole("button", { name: "Réabonner ce prospect aux invitations" }).click();
    await attendreToast(page, "Prospect réabonné aux communications");
  });

  await etape("clôture de l'événement : confirmation, absents marqués, réponses closes côté public", async () => {
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Clôturer" }).click();
    const confirmation = dialogue(page, "Clôturer cet événement ?");
    await expect(confirmation).toContainText("marqués comme absents");
    await confirmation.getByRole("button", { name: "Clôturer définitivement" }).click();
    await attendreToast(page, "Événement clôturé.");
    await expect(page.getByRole("button", { name: "Clôturer", exact: true })).toHaveCount(0);
    await page.goto(rsvpPath);
    const clos = page.getByRole("status").filter({ hasText: "Cet événement est terminé." });
    await expect(clos).toBeVisible();
    await expect(clos).toContainText("Il n'est plus possible de répondre à cette invitation.");
    // La désinscription a décliné l'invitation : c'est la dernière réponse rappelée.
    await expect(clos).toContainText("Votre dernière réponse : Vous ne venez pas.");
    await expect(page.getByRole("button", { name: "Oui, je viens" })).toHaveCount(0);
  });
});

test("événement : retirer un invité, supprimer avec confirmation, plus de trace", async ({ page }) => {
  await etape("retirer l'invité de la liste le fait disparaître durablement, le prospect reste", async () => {
    await page.goto(`/events/${eventId}`);
    // Master demande confirmation avant de retirer un invité : annuler le garde, confirmer le retire.
    await page.getByRole("button", { name: `Retirer ${nomComplet} de la liste` }).click();
    const confirmation = dialogue(page, "Retirer cet invité ?");
    await expect(confirmation).toContainText(`${nomComplet} sera retiré(e) de la liste de cet événement. Le prospect reste dans votre CRM.`);
    await confirmation.getByRole("button", { name: "Annuler" }).click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByText("Liste des invités (1)")).toBeVisible();
    await page.getByRole("button", { name: `Retirer ${nomComplet} de la liste` }).click();
    await dialogue(page, "Retirer cet invité ?").getByRole("button", { name: "Retirer", exact: true }).click();
    await attendreToast(page, "Invité retiré de la liste");
    await expect(page.getByText("Aucun invité sur la liste pour cet événement.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Liste des invités (0)")).toBeVisible();
    await page.goto(`/crm/contacts/${contactId}`);
    await verifierUnSeulH1(page, nomComplet);
  });

  await etape("supprimer l'événement : annuler conserve, confirmer supprime et ramène à la liste", async () => {
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Supprimer l'événement" }).click();
    const confirmation = dialogue(page, "Supprimer cet événement ?");
    await expect(confirmation).toContainText("Les prospects restent dans votre CRM.");
    await confirmation.getByRole("button", { name: "Annuler" }).click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(evenement.titre);

    await page.getByRole("button", { name: "Supprimer l'événement" }).click();
    await dialogue(page, "Supprimer cet événement ?").getByRole("button", { name: "Supprimer", exact: true }).click();
    await attendreToast(page, "Événement supprimé");
    await expect(page).toHaveURL(/\/events$/);
    await expect(page.getByRole("heading", { name: evenement.titre, level: 3 })).toHaveCount(0);
  });

  await etape("l'ancien lien d'invitation est désormais invalide, la fiche événement introuvable", async () => {
    await page.goto(rsvpPath);
    await verifierUnSeulH1(page, "Ce lien ne fonctionne pas");
    await page.goto(`/events/${eventId}`);
    await verifierUnSeulH1(page, "Événement introuvable");
  });

  await etape("nettoyage : le prospect de test est supprimé par l'interface", async () => {
    await page.goto(`/crm/contacts/${contactId}`);
    await page.getByRole("button", { name: "Supprimer ce prospect définitivement" }).click();
    await dialogue(page, "Supprimer ce prospect ?").getByRole("button", { name: "Supprimer définitivement" }).click();
    await attendreToast(page, "Prospect supprimé définitivement");
  });
});
