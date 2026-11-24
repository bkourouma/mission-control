import type { Locator, Page } from "@playwright/test";
import { attendreToast, creerSite, etape, expect, test } from "./support";

// Parcours e2e « mots-clés » : suivi des positions (ajout, fiche, retrait, import fichier), Explorer et sous-pages.
// DataForSEO, Search Console et le worker ne sont pas configurés : les écrans doivent l'expliquer clairement.

const gererPanneau = (page: Page) => page.getByRole("region", { name: "Gérer les mots-clés" });
// `exact` : le tableau défilant intérieur est lui aussi une région (« Mots-clés suivis : position, … (défilement horizontal possible) »).
const tableauSuivis = (page: Page) => page.getByRole("region", { name: "Mots-clés suivis", exact: true });
const ligneMotCle = (page: Page, q: string) => tableauSuivis(page).getByRole("button", { name: `Détails du mot-clé « ${q} »` });

async function ouvrirVueEnsemble(page: Page, siteId: string) {
  await page.goto(`/seo/${siteId}/positions/vue-ensemble`);
  await expect(page.getByRole("heading", { name: "Vue d'ensemble", level: 2 })).toBeVisible();
}

// Recharge puis attend que la page soit affichée (tableau des mots-clés suivis visible) ; aucune attente de « réseau calme » :
// un utilisateur n'attend pas non plus, et le garde-fou console doit rester vert même s'il agit tout de suite.
async function recharger(page: Page) {
  await page.reload();
  await expect(tableauSuivis(page)).toBeVisible();
}

async function ouvrirFormulaireAjout(page: Page) {
  const panneau = gererPanneau(page);
  const ouvrir = panneau.getByRole("button", { name: "Ajouter ou importer" });
  // Sans mot-clé le panneau est ouvert d'office (bouton « Replier ») ; sinon on l'ouvre comme un utilisateur.
  if (await ouvrir.isVisible()) await ouvrir.click();
  await expect(panneau.getByRole("heading", { name: "Ajouter un mot-clé" })).toBeVisible();
  return panneau;
}

async function ajouter(page: Page, panneau: Locator, q: string, opts: { tags?: string; page?: string } = {}) {
  await panneau.getByLabel("Mot-clé", { exact: true }).fill(q);
  await panneau.getByLabel("Étiquettes (séparées par des virgules, facultatif)").fill(opts.tags ?? "");
  await panneau.getByLabel("Page cible (facultatif)").fill(opts.page ?? "");
  await panneau.getByRole("button", { name: "Ajouter et suivre" }).click();
}

test("mots-clés : ajout, erreurs, fiche, retrait, import fichier, persistance", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));

  await etape("vue d'ensemble : site sans mot-clé, panneau de gestion ouvert", async () => {
    await ouvrirVueEnsemble(page, site.id);
    const panneau = gererPanneau(page);
    await expect(panneau.getByRole("heading", { name: "Gérer les mots-clés" })).toBeVisible();
    await expect(panneau.getByRole("button", { name: /Replier|Ajouter ou importer/ })).toBeVisible();
    await expect(panneau.getByRole("heading", { name: "Ajouter un mot-clé" })).toBeVisible();
    await expect(panneau.getByRole("heading", { name: "Importer un fichier" })).toBeVisible();
    await expect(panneau.getByRole("button", { name: "Importer depuis Search Console" })).toBeVisible();
  });

  await etape("erreur : champ vide", async () => {
    const panneau = await ouvrirFormulaireAjout(page);
    await panneau.getByRole("button", { name: "Ajouter et suivre" }).click();
    await expect(panneau.getByRole("alert").filter({ hasText: "Saisissez un mot-clé." })).toBeVisible();
  });

  await etape("erreur : page cible invalide", async () => {
    const panneau = gererPanneau(page);
    await ajouter(page, panneau, "agence web abidjan", { page: "pas une adresse" });
    await expect(panneau.getByRole("alert").filter({ hasText: "La page cible doit être une adresse complète" })).toBeVisible();
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  });

  await etape("ajout d'un premier mot-clé avec étiquettes et page cible", async () => {
    const panneau = gererPanneau(page);
    await ajouter(page, panneau, "agence web abidjan", { tags: "marque, local", page: "/services" });
    await attendreToast(page, "« agence web abidjan » est ajouté au suivi");
    await expect(ligneMotCle(page, "agence web abidjan")).toBeVisible();
    await expect(panneau.getByText("1 / 500 mots-clés suivis").first()).toBeVisible();
    // Le formulaire est vidé après un ajout réussi.
    await expect(panneau.getByLabel("Mot-clé", { exact: true })).toHaveValue("");
  });

  await etape("erreur : doublon", async () => {
    const panneau = gererPanneau(page);
    await ajouter(page, panneau, "agence web abidjan");
    await expect(panneau.getByRole("alert").filter({ hasText: "Ce mot-clé est déjà suivi." })).toBeVisible();
  });

  await etape("ajout de deux autres mots-clés", async () => {
    const panneau = gererPanneau(page);
    await ajouter(page, panneau, "creation site internet", { tags: "service", page: "https://example.com/creation" });
    await attendreToast(page, "« creation site internet » est ajouté au suivi");
    await expect(ligneMotCle(page, "creation site internet")).toBeVisible();
    await ajouter(page, panneau, "referencement naturel ci");
    await attendreToast(page, "« referencement naturel ci » est ajouté au suivi");
    await expect(ligneMotCle(page, "referencement naturel ci")).toBeVisible();
    await expect(panneau.getByText("3 / 500 mots-clés suivis").first()).toBeVisible();
  });

  await etape("après rechargement, les trois mots-clés sont toujours suivis", async () => {
    await recharger(page);
    for (const q of ["agence web abidjan", "creation site internet", "referencement naturel ci"]) {
      await expect(ligneMotCle(page, q)).toBeVisible();
    }
    await expect(gererPanneau(page).getByText("3 / 500 mots-clés suivis").first()).toBeVisible();
  });

  await etape("fiche : modification des étiquettes et de la page cible", async () => {
    await ligneMotCle(page, "creation site internet").click();
    const fiche = page.getByRole("dialog");
    await expect(fiche.getByRole("heading", { name: "creation site internet" })).toBeVisible();
    await expect(fiche.getByLabel("Étiquettes (séparées par des virgules)")).toHaveValue("service");
    await expect(fiche.getByLabel("Page cible (facultative)")).toHaveValue("https://example.com/creation");

    // Page cible invalide : message dans la fiche, rien n'est enregistré.
    await fiche.getByLabel("Page cible (facultative)").fill("n'importe quoi");
    await fiche.getByRole("button", { name: "Enregistrer" }).click();
    await expect(fiche.getByRole("alert").filter({ hasText: "La page cible doit être une adresse complète" })).toBeVisible();

    await fiche.getByLabel("Étiquettes (séparées par des virgules)").fill("service, prioritaire");
    await fiche.getByLabel("Page cible (facultative)").fill("/creation-de-site");
    await fiche.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Mot-clé mis à jour");
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  await etape("après rechargement, la modification persiste", async () => {
    await recharger(page);
    await ligneMotCle(page, "creation site internet").click();
    const fiche = page.getByRole("dialog");
    await expect(fiche.getByLabel("Étiquettes (séparées par des virgules)")).toHaveValue("service, prioritaire");
    await expect(fiche.getByLabel("Page cible (facultative)")).toHaveValue("/creation-de-site");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
  });

  await etape("fiche : retrait avec confirmation (annulation puis confirmation)", async () => {
    await ligneMotCle(page, "referencement naturel ci").click();
    const fiche = page.getByRole("dialog");
    await fiche.getByRole("button", { name: "Retirer ce mot-clé" }).click();
    await expect(fiche.getByRole("button", { name: "Confirmer le retrait" })).toBeVisible();
    await fiche.getByRole("button", { name: "Annuler" }).click();
    await expect(fiche.getByRole("button", { name: "Confirmer le retrait" })).toBeHidden();
    await fiche.getByRole("button", { name: "Retirer ce mot-clé" }).click();
    await fiche.getByRole("button", { name: "Confirmer le retrait" }).click();
    await attendreToast(page, "Mot-clé retiré");
    await expect(ligneMotCle(page, "referencement naturel ci")).toHaveCount(0);
    await expect(gererPanneau(page).getByText("2 / 500 mots-clés suivis").first()).toBeVisible();
  });

  await etape("après rechargement, le retrait persiste", async () => {
    await recharger(page);
    await expect(ligneMotCle(page, "agence web abidjan")).toBeVisible();
    await expect(ligneMotCle(page, "referencement naturel ci")).toHaveCount(0);
    await expect(gererPanneau(page).getByText("2 / 500 mots-clés suivis").first()).toBeVisible();
  });

  await etape("import d'un fichier CSV : ajouts, doublon et lignes ignorées signalés", async () => {
    const panneau = await ouvrirFormulaireAjout(page);
    const csv = [
      "mot-clé;étiquettes;page cible",
      "hebergement web ci;hebergement|pro;/hebergement",
      "agence web abidjan;;", // déjà suivi
      "x;;", // trop court
      "logo entreprise abidjan;branding;pas une page", // page cible invalide
      "nom de domaine ci;;",
    ].join("\n");
    await panneau.getByLabel("Fichier .csv ou .txt (1 Mo au plus)").setInputFiles({ name: "mots-cles.csv", mimeType: "text/csv", buffer: Buffer.from(csv, "utf-8") });
    const importer = panneau.getByRole("button", { name: /^Importer « mots-cles\.csv »/ });
    await expect(importer).toBeEnabled();
    await importer.click();
    await attendreToast(page, "mots-cles.csv");
    // Rapport affiché dans le panneau.
    await expect(panneau.getByText(/mots-cles\.csv : \d+ lignes? lues?/)).toBeVisible();
    await expect(panneau.getByText(/2 ajoutés au suivi/)).toBeVisible();
    await expect(panneau.getByText(/1 déjà suivi/)).toBeVisible();
    await expect(panneau.getByText(/refusé|trop court/).first()).toBeVisible();
    await ligneMotCle(page, "hebergement web ci").waitFor();
    await expect(ligneMotCle(page, "nom de domaine ci")).toBeVisible();
    await expect(ligneMotCle(page, "agence web abidjan")).toHaveCount(1);
  });

  await etape("import d'un fichier TXT (un mot-clé par ligne) puis fermeture du rapport", async () => {
    const panneau = gererPanneau(page);
    await panneau.getByLabel("Fichier .csv ou .txt (1 Mo au plus)").setInputFiles({ name: "liste.txt", mimeType: "text/plain", buffer: Buffer.from("seo cote d ivoire\nhebergement web ci\n", "utf-8") });
    await panneau.getByLabel("Étiquettes communes à tous les mots-clés du fichier (facultatif)").fill("import-txt");
    await panneau.getByRole("button", { name: /^Importer « liste\.txt »/ }).click();
    await attendreToast(page, "liste.txt");
    await expect(panneau.getByText(/liste\.txt : \d+ lignes? lues?/)).toBeVisible();
    await expect(panneau.getByText(/1 ajouté au suivi/)).toBeVisible();
    await expect(panneau.getByText(/1 déjà suivi/)).toBeVisible();
    await expect(ligneMotCle(page, "seo cote d ivoire")).toBeVisible();
    await panneau.getByRole("button", { name: "Fermer le rapport" }).click();
    await expect(panneau.getByText(/liste\.txt : \d+ lignes? lues?/)).toBeHidden();
  });

  await etape("après rechargement, les mots-clés importés persistent", async () => {
    await recharger(page);
    for (const q of ["hebergement web ci", "nom de domaine ci", "seo cote d ivoire", "agence web abidjan", "creation site internet"]) {
      await expect(ligneMotCle(page, q)).toBeVisible();
    }
    await expect(ligneMotCle(page, "logo entreprise abidjan")).toHaveCount(0);
    await expect(gererPanneau(page).getByText("5 / 500 mots-clés suivis").first()).toBeVisible();
  });

  await etape("import Search Console sans Search Console configuré : message clair, pas de plantage", async () => {
    const panneau = await ouvrirFormulaireAjout(page);
    await panneau.getByRole("button", { name: "Importer depuis Search Console" }).click();
    await attendreToast(page, "Aucune requête Search Console à importer");
    await expect(panneau.getByText(/Aucune requête Search Console à importer : le site n'a pas de données Search Console/)).toBeVisible();
    await panneau.getByRole("button", { name: "Fermer le rapport" }).last().click();
  });

  await etape("« Relever maintenant » : DataForSEO non configuré, message explicite et lancement impossible", async () => {
    const panneau = gererPanneau(page);
    await panneau.getByRole("button", { name: "Relever maintenant", exact: true }).click();
    await expect(panneau.getByText("DataForSEO n'est pas configuré : le relevé est indisponible.")).toBeVisible();
    await expect(panneau.getByRole("button", { name: /Lancer le relevé/ })).toBeDisabled();
  });
});

test("fiche d'un mot-clé ouverte immédiatement après chargement : aucune erreur d'hydratation", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));
  await etape("ajout d'un mot-clé par l'interface", async () => {
    await ouvrirVueEnsemble(page, site.id);
    await ajouter(page, gererPanneau(page), "hydratation rapide");
    await attendreToast(page, "« hydratation rapide » est ajouté au suivi");
  });
  for (let i = 1; i <= 3; i++) {
    await etape(`chargement n°${i} : on ouvre la fiche dès que la ligne est affichée, sans attendre la fin du chargement`, async () => {
      await page.goto(`/seo/${site.id}/positions/vue-ensemble`, { waitUntil: "commit" });
      // Comme un utilisateur rapide : si la page n'est pas encore interactive, le clic est refait jusqu'à ce que la fiche s'ouvre.
      // Un clic fait avant l'hydratation peut être rejoué par React plus de 2 s après (machine chargée) : la fiche, modale, est
      // alors déjà ouverte et masque le tableau ; on ne reclique donc que si elle n'est pas encore affichée.
      const fiche = page.getByRole("dialog").getByRole("heading", { name: "hydratation rapide" });
      await expect(async () => {
        if (!(await fiche.isVisible())) await ligneMotCle(page, "hydratation rapide").click({ timeout: 2_000 });
        await expect(fiche).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    });
  }
});

test("explorer un mot-clé sans DataForSEO configuré : message clair", async ({ page, request }) => {
  const site = await creerSite(request);
  await etape("page Explorer", async () => {
    await page.goto(`/seo/${site.id}/mots-cles`);
    await expect(page.getByRole("heading", { name: "Recherche de mots-clés", level: 1 })).toBeVisible();
    // Un seul titre de niveau 1 par page (le sous-écran est un h2).
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Explorer un mot-clé", level: 2 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Quel mot-clé voulez-vous explorer ?" })).toBeVisible();
  });
  await etape("recherche d'un mot-clé", async () => {
    await page.getByRole("searchbox", { name: "Mot-clé" }).fill("agence web abidjan");
    await page.getByRole("button", { name: "Rechercher" }).click();
    // Sans identifiants DataForSEO : explication claire et lien vers les paramètres, jamais d'écran vide ni d'erreur technique.
    await expect(page.getByText("DataForSEO non configuré")).toBeVisible();
    await expect(page.getByText(/Les identifiants DataForSEO ne sont pas renseignés/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Ouvrir les Paramètres" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
    await expect(page.getByText(/Application error|Internal Server Error|\[object/i)).toHaveCount(0);
  });
});

test("sous-pages mots-clés et positions : chargement sans erreur, contenu explicite sans données", async ({ page, request }) => {
  // Six routes visitées pour la première fois du lancement : sous charge, `next dev` met 12 à 20 s à compiler chacune
  // (journal du serveur du 22/11 : 11,9 à 19,6 s par page), soit à elles seules presque les 120 s par défaut. Délai élargi
  // pour CE test seulement ; chaque assertion garde son propre délai.
  test.setTimeout(240_000);
  const site = await creerSite(request);
  const pages: Array<[string, string]> = [
    [`/seo/${site.id}/mots-cles/idees`, "Idées de mots-clés"],
    [`/seo/${site.id}/mots-cles/listes`, "Listes de mots-clés"],
    [`/seo/${site.id}/mots-cles/strategie`, "Stratégie de contenu"],
    [`/seo/${site.id}/positions/pages`, "Pages"],
    [`/seo/${site.id}/positions/cannibalisation`, "Cannibalisation"],
    [`/seo/${site.id}/positions/elements-serp`, "Éléments SERP"],
  ];
  for (const [url, titre] of pages) {
    await etape(`${titre} (${url})`, async () => {
      const res = await page.goto(url);
      expect(res?.status()).toBeLessThan(400);
      await expect(page).toHaveTitle(new RegExp(titre.replace(/[()]/g, "\\$&")));
      const main = page.locator("main").first();
      await expect(main).toBeVisible();
      // Contenu explicite : au moins un titre ou un paragraphe, aucune page blanche ni erreur technique.
      await expect(main.locator("h1, h2, h3").first()).toBeVisible();
      await expect(page.getByText(/Application error|Internal Server Error|Something went wrong/i)).toHaveCount(0);
    });
  }
});
