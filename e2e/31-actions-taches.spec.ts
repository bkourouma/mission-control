import { creerSite, etape, expect, test, uniq } from "./support";

// Plan d'actions /seo/[siteId]/actions : idées (actualiser, créer une tâche, écarter, rétablir) et tâches
// (créer, valider, modifier, changer de statut, supprimer), avec persistance vérifiée après rechargement.
//
// Source des idées : une idée est CALCULÉE à partir des données du site. Un site neuf n'en a aucune. On ajoute donc
// un mot-clé suivi via l'API REST de l'application (`POST /api/seo/{id}/mots-cles`, seule ligne de base hors interface) :
// la règle « mot-clé suivi sans document » produit l'idée « Créer un contenu pour « ... » ».

test("plan d'actions : idées, tâches, statuts, suppression, persistance", async ({ page, request }) => {
  const site = await etape("site de départ créé par l'API", () => creerSite(request));
  const motCle = uniq("velo").replace(/-/g, " ");
  const url = `/seo/${site.id}/actions`;
  const titreIdee = `Créer un contenu pour « ${motCle} »`;

  await etape("ligne de base : un mot-clé suivi (API REST de l'application)", async () => {
    const res = await request.post(`/api/seo/${site.id}/mots-cles`, { data: { query: motCle } });
    expect(res.status(), await res.text()).toBe(201);
  });

  await etape("onglet Tâches : état vide clair", async () => {
    await page.goto(`${url}?onglet=taches`);
    await expect(page.getByText("Aucune tâche. Créez-en une ou transformez une idée.")).toBeVisible();
  });

  const carte = page.getByRole("article").filter({ has: page.getByRole("heading", { name: titreIdee }) });

  await etape("onglet Idées : l'idée issue du mot-clé suivi apparaît", async () => {
    await page.goto(url);
    await expect(page.getByRole("tab", { name: "Idées" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { name: titreIdee })).toBeVisible();
  });

  await etape("Actualiser : recalcul sans réseau, aucune erreur, l'idée reste unique", async () => {
    await page.getByRole("button", { name: "Actualiser" }).click();
    await expect(page.getByRole("button", { name: "Actualiser" })).toBeEnabled();
    // (l'annonceur de routes de Next est aussi un role=alert, mais vide)
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: titreIdee })).toHaveCount(1);
  });

  await etape("Écarter l'idée : elle quitte la liste des nouvelles et reste écartée après rechargement", async () => {
    // La liste se met à jour avant la réponse du serveur : on attend l'enregistrement avant de recharger.
    const enregistre = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/actions/idees/"));
    await carte.getByRole("button", { name: `Écarter l'idée : ${titreIdee}`, exact: true }).click();
    // Le filtre par défaut est « Nouvelles » : l'idée écartée disparaît tout de suite de la liste.
    await expect(page.getByRole("heading", { name: titreIdee })).toHaveCount(0);
    expect((await enregistre).ok()).toBe(true);
    await page.reload();
    // Filtre par défaut = « Nouvelles » : l'idée écartée n'y est plus.
    await expect(page.getByText("Aucune idée pour ces filtres.")).toBeVisible();
    await expect(page.getByRole("heading", { name: titreIdee })).toHaveCount(0);
    await page.getByLabel("Statut").selectOption({ label: "Écartées" });
    await expect(carte.getByText("Écartée")).toBeVisible();
  });

  await etape("Rétablir l'idée : elle redevient nouvelle, persistant au rechargement", async () => {
    const enregistre = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/actions/idees/"));
    await carte.getByRole("button", { name: `Rétablir l'idée : ${titreIdee}`, exact: true }).click();
    // Filtre « Écartées » : l'idée rétablie quitte cette vue.
    await expect(page.getByRole("heading", { name: titreIdee })).toHaveCount(0);
    expect((await enregistre).ok()).toBe(true);
    await page.reload();
    await expect(carte.getByRole("button", { name: `Créer une tâche : ${titreIdee}`, exact: true })).toBeVisible();
  });

  await etape("Créer une tâche depuis l'idée (Responsable, Échéance, Priorité)", async () => {
    await carte.getByRole("button", { name: `Créer une tâche : ${titreIdee}`, exact: true }).click();
    await carte.getByLabel("Responsable (facultatif)").fill("Awa Traoré");
    await carte.getByLabel("Échéance (facultatif)").fill("2031-03-15");
    await carte.getByLabel("Priorité de la tâche").selectOption({ label: "Haute" });
    await carte.getByRole("button", { name: "Créer", exact: true }).click();
    await expect(carte.getByRole("status").filter({ hasText: "Tâche créée" })).toBeVisible();
  });

  await etape("la tâche existe dans l'onglet Tâches avec les valeurs saisies, après rechargement", async () => {
    await page.goto(`${url}?onglet=taches`);
    await expect(carte).toBeVisible();
    await expect(carte.getByText("Awa Traoré")).toBeVisible();
    await expect(carte.getByText("Priorité : Haute")).toBeVisible();
    await expect(carte.getByText(/15 mars 2031/)).toBeVisible();
    await expect(carte.getByText("Origine :")).toBeVisible();
  });

  await etape("l'idée est désormais « transformée en tâche » et plus proposée comme nouvelle", async () => {
    await page.goto(url);
    await expect(page.getByText("Aucune idée pour ces filtres.")).toBeVisible();
    await page.getByLabel("Statut").selectOption({ label: "Transformées en tâche" });
    await expect(carte.getByText("Transformée en tâche")).toBeVisible();
  });

  const titre = `Refaire la page d'accueil ${uniq("t")}`;
  const titreModifie = `${titre} (v2)`;
  const tache = page.getByRole("article").filter({ has: page.getByRole("heading", { name: titre, exact: true }) });
  const tacheV2 = page.getByRole("article").filter({ has: page.getByRole("heading", { name: titreModifie, exact: true }) });

  await etape("Nouvelle tâche : un titre vide est refusé avec un message près du champ", async () => {
    await page.goto(`${url}?onglet=taches`);
    await page.getByRole("button", { name: "Nouvelle tâche" }).click();
    const fenetre = page.getByRole("dialog", { name: "Nouvelle tâche" });
    await fenetre.getByRole("button", { name: "Créer la tâche" }).click();
    await expect(fenetre.getByRole("alert")).toBeVisible();
    await expect(fenetre.getByLabel("Titre")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  await etape("Nouvelle tâche : saisie complète puis « Créer la tâche »", async () => {
    const fenetre = page.getByRole("dialog", { name: "Nouvelle tâche" });
    await fenetre.getByLabel("Titre").fill(titre);
    await fenetre.getByLabel("Type").selectOption({ label: "Autre" });
    await fenetre.getByLabel("Priorité").selectOption({ label: "Urgente" });
    await fenetre.getByLabel("Responsable (facultatif)").fill("Moussa");
    await fenetre.getByLabel("Échéance (facultatif)").fill("2032-01-10");
    await fenetre.getByLabel("Description (facultatif)").fill("Revoir le titre et le premier écran.");
    await fenetre.getByRole("button", { name: "Créer la tâche" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(tache).toBeVisible();
  });

  await etape("persistance : la tâche est intacte après rechargement", async () => {
    await page.reload();
    await expect(tache).toBeVisible();
    await expect(tache.getByText("Priorité : Urgente")).toBeVisible();
    await expect(tache.getByText("Moussa")).toBeVisible();
    await expect(tache.getByText(/10 janvier 2032/)).toBeVisible();
    await expect(tache.getByText("Revoir le titre et le premier écran.")).toBeVisible();
    await expect(tache.getByText("Statut : À faire")).toBeVisible();
  });

  await etape("Modifier : annuler ne change rien, puis changer le titre et le responsable", async () => {
    const modifier = tache.getByRole("button", { name: `Modifier la tâche : ${titre}`, exact: true });
    await modifier.click();
    const fenetre = page.getByRole("dialog", { name: "Modifier la tâche" });
    await fenetre.getByLabel("Titre").fill("Titre abandonné");
    await fenetre.getByRole("button", { name: "Annuler" }).click();
    await expect(tache).toBeVisible();

    await modifier.click();
    const f2 =page.getByRole("dialog", { name: "Modifier la tâche" });
    await expect(f2.getByLabel("Titre")).toHaveValue(titre);
    await f2.getByLabel("Titre").fill(titreModifie);
    await f2.getByLabel("Responsable (facultatif)").fill("Fatou");
    await f2.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(tacheV2).toBeVisible();
    await page.reload();
    await expect(tacheV2.getByText("Fatou")).toBeVisible();
    await expect(tacheV2.getByText("Moussa")).toHaveCount(0);
  });

  await etape("Statut : À faire -> En cours -> Fait, persistant", async () => {
    await tacheV2.getByRole("button", { name: `Passer à : En cours : ${titreModifie}`, exact: true }).click();
    await expect(tacheV2.getByText("Statut : En cours")).toBeVisible();
    await page.reload();
    await expect(tacheV2.getByText("Statut : En cours")).toBeVisible();
    await tacheV2.getByRole("button", { name: `Terminer : ${titreModifie}`, exact: true }).click();
    await expect(tacheV2.getByText("Statut : Fait")).toBeVisible();
    await expect(tacheV2.getByText(/Fait le /)).toBeVisible();
    await page.reload();
    await expect(tacheV2.getByText("Statut : Fait")).toBeVisible();
  });

  await etape("Filtre Statut : « En cours » masque la tâche terminée, « Fait » la montre", async () => {
    await page.getByLabel("Statut").selectOption({ label: "En cours" });
    await expect(tacheV2).toHaveCount(0);
    await page.getByLabel("Statut").selectOption({ label: "Fait" });
    await expect(tacheV2).toBeVisible();
  });

  await etape("Supprimer : annuler garde la tâche, confirmer la supprime définitivement", async () => {
    await page.getByLabel("Statut").selectOption({ label: "Tous" });
    const supprimer = tacheV2.getByRole("button", { name: `Supprimer la tâche : ${titreModifie}`, exact: true });
    await supprimer.click();
    const fenetre = page.getByRole("dialog", { name: "Supprimer cette tâche ?" });
    await expect(fenetre).toContainText(titreModifie);
    await fenetre.getByRole("button", { name: "Annuler" }).click();
    await expect(tacheV2).toBeVisible();

    await supprimer.click();
    await page.getByRole("dialog", { name: "Supprimer cette tâche ?" }).getByRole("button", { name: "Supprimer" }).click();
    await expect(tacheV2).toHaveCount(0);
    await page.reload();
    await expect(tacheV2).toHaveCount(0);
  });
});
