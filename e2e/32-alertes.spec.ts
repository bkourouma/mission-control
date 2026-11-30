import { creerSite, etape, expect, test, uniq } from "./support";
import { amorcerAlertes } from "./support/alertes";

// Alertes /seo/[siteId]/alertes : liste (filtres, états vides), Réglages (enregistrement persistant) et
// Règles personnalisées (créer, aperçu, valider, modifier, désactiver, supprimer).
//
// Ligne de base : une règle porte sur un mot-clé suivi ; on en ajoute un par l'API REST de l'application
// (`POST /api/seo/{id}/mots-cles`), seule étape hors interface. Aucune alerte n'est produite sans worker :
// le premier test couvre les états vides et les filtres ; le second amorce des alertes directement dans la base de
// test (e2e/support/alertes.ts) puis pilote les cartes par l'interface.

test("alertes : liste, filtres, réglages persistants, règles personnalisées", async ({ page, request }) => {
  const site = await etape("site de départ créé par l'API", () => creerSite(request));
  const motCle = uniq("chaussures").replace(/-/g, " ");
  const url = `/seo/${site.id}/alertes`;

  await etape("ligne de base : un mot-clé suivi (API REST de l'application)", async () => {
    const res = await request.post(`/api/seo/${site.id}/mots-cles`, { data: { query: motCle } });
    expect(res.status(), await res.text()).toBe(201);
  });

  await etape("onglet Alertes : état vide « tout va bien » sur le filtre par défaut", async () => {
    await page.goto(url);
    await expect(page.getByRole("tab", { name: "Alertes" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("Aucune alerte ouverte. Tout va bien.")).toBeVisible();
    await expect(page.getByText("Aucune alerte", { exact: true })).toBeVisible();
  });

  await etape("filtres : message d'état vide adapté à chaque combinaison", async () => {
    await page.getByLabel("Statut").selectOption({ label: "Résolues" });
    await expect(page.getByText("Aucune alerte ne correspond à ces filtres. Élargissez la période ou changez de statut.")).toBeVisible();
    await page.getByLabel("Statut").selectOption({ label: "Ouvertes" });
    await page.getByLabel("Gravité").selectOption({ index: 1 });
    await expect(page.getByText("Aucune alerte ouverte ne correspond à ces filtres. Tout va bien de ce côté.")).toBeVisible();
    await page.getByLabel("Gravité").selectOption({ label: "Toutes" });
    await page.getByLabel("Période").selectOption({ label: "Toute la période" });
    await page.getByLabel("Type").selectOption({ index: 1 });
    await expect(page.getByText("Aucune alerte ouverte ne correspond à ces filtres. Tout va bien de ce côté.")).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  });

  await etape("onglet Réglages : valeurs par défaut, « Enregistrer » désactivé sans modification", async () => {
    await page.getByRole("tab", { name: "Réglages" }).click();
    await expect(page.getByRole("switch", { name: "Alertes de ce site" })).toBeChecked();
    await expect(page.getByLabel("Places perdues")).toHaveValue("5");
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await expect(page.getByText("Aucune modification.")).toBeVisible();
  });

  await etape("Réglages : un seuil invalide est refusé près du champ, rien n'est enregistré", async () => {
    await page.getByLabel("Places perdues").fill("0");
    await expect(page.getByLabel("Places perdues")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await page.getByLabel("Places perdues").fill("abc");
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  await etape("Réglages : modifier un seuil, un interrupteur et l'étiquette, puis « Enregistrer »", async () => {
    await page.getByLabel("Places perdues").fill("8");
    await page.getByRole("switch", { name: "Récapitulatif hebdomadaire" }).click();
    await page.getByLabel("Étiquette prioritaire").fill("Vedette");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText("Réglages enregistrés.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  await etape("Réglages : les valeurs persistent après rechargement", async () => {
    await page.goto(`${url}?onglet=reglages`);
    await expect(page.getByLabel("Places perdues")).toHaveValue("8");
    await expect(page.getByRole("switch", { name: "Récapitulatif hebdomadaire" })).not.toBeChecked();
    await expect(page.getByLabel("Étiquette prioritaire")).toHaveValue("vedette");
    await expect(page.getByRole("switch", { name: "Chute de position" })).toBeChecked();
  });

  await etape("Réglages : couper « Alertes de ce site » grise les autres réglages, persistant", async () => {
    await page.getByRole("switch", { name: "Alertes de ce site" }).click();
    await expect(page.getByRole("switch", { name: "Chute de position" })).toBeDisabled();
    await expect(page.getByLabel("Places perdues")).toBeDisabled();
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText("Réglages enregistrés.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("switch", { name: "Alertes de ce site" })).not.toBeChecked();
    await expect(page.getByLabel("Places perdues")).toHaveValue("8");
    // Réactivation pour laisser le site dans un état normal.
    await page.getByRole("switch", { name: "Alertes de ce site" }).click();
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText("Réglages enregistrés.")).toBeVisible();
  });

  const nomRegle = `Perte sur ${uniq("r")}`;
  const nomModifie = `${nomRegle} (révisée)`;

  await etape("onglet Règles personnalisées : état vide explicite et compteur", async () => {
    await page.getByRole("tab", { name: "Règles personnalisées" }).click();
    await expect(page.getByText("Aucune règle personnalisée pour le moment.")).toBeVisible();
    await expect(page.getByText("0 sur 10 règles")).toBeVisible();
  });

  await etape("Nouvelle règle : aperçu en direct selon Condition, Seuil et Appareil", async () => {
    await page.getByRole("button", { name: "Nouvelle règle" }).click();
    const apercu = page.getByTestId("rule-preview");
    await expect(apercu).toContainText("Perd 5 places ou plus");
    await expect(apercu).toContainText("pour le mot-clé (à choisir)");
    await page.getByLabel("Seuil (N)").fill("12");
    await page.getByLabel("Appareil").selectOption({ label: "Mobile" });
    await expect(apercu).toContainText("Perd 12 places ou plus (mobile)");
    await page.getByLabel("Condition").selectOption({ label: "Entre dans le top N" });
    await expect(apercu).toContainText("Entre dans le top 12 (mobile)");
    await page.getByLabel("Mot-clé", { exact: true }).selectOption({ label: motCle });
    await expect(apercu).toContainText(`pour le mot-clé « ${motCle} »`);
    await page.getByLabel("Seuil (N)").fill("");
    await expect(apercu).toContainText("Saisissez un seuil entre 1 et 100");
  });

  await etape("Nouvelle règle : nom vide, seuil vide et mot-clé non choisi sont refusés", async () => {
    await page.getByLabel("Mot-clé", { exact: true }).selectOption({ label: "Choisir un mot-clé…" });
    await page.getByRole("button", { name: "Créer la règle" }).click();
    await expect(page.getByLabel("Nom de la règle")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Seuil (N)")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Mot-clé", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("form", { name: "Nouvelle règle" })).toBeVisible();
  });

  await etape("Nouvelle règle : un seuil hors bornes (101) est refusé", async () => {
    await page.getByLabel("Seuil (N)").fill("101");
    await page.getByRole("button", { name: "Créer la règle" }).click();
    await expect(page.getByLabel("Seuil (N)")).toHaveAttribute("aria-invalid", "true");
  });

  await etape("Nouvelle règle : saisie valide puis « Créer la règle »", async () => {
    await page.getByLabel("Nom de la règle").fill(nomRegle);
    await page.getByLabel("Condition").selectOption({ label: "Perd N places ou plus" });
    await page.getByLabel("Mot-clé", { exact: true }).selectOption({ label: motCle });
    await page.getByLabel("Seuil (N)").fill("7");
    await page.getByLabel("Appareil").selectOption({ label: "Ordinateur" });
    await expect(page.getByRole("checkbox", { name: "Règle active" })).toBeChecked();
    await page.getByRole("button", { name: "Créer la règle" }).click();
    await expect(page.getByRole("form", { name: "Nouvelle règle" })).toHaveCount(0);
    const regle = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: nomRegle }) });
    await expect(regle).toContainText("Perd 7 places ou plus (ordinateur)");
    await expect(regle).toContainText(motCle);
    await expect(page.getByText("1 sur 10 règles")).toBeVisible();
  });

  const regle = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: nomRegle, exact: true }) });
  const regleV2 = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: nomModifie, exact: true }) });

  await etape("persistance : la règle est toujours là après rechargement", async () => {
    await page.goto(`${url}?onglet=regles`);
    await expect(regle).toContainText("Perd 7 places ou plus (ordinateur)");
    await expect(regle).toContainText("Active");
  });

  await etape("Modifier : « Enregistrer » est inactif tant que rien ne change, puis nom et seuil changent", async () => {
    await regle.getByRole("button", { name: `Modifier la règle ${nomRegle}` }).click();
    const formulaire = page.getByRole("form", { name: "Modifier la règle" });
    await expect(formulaire.getByLabel("Nom de la règle")).toHaveValue(nomRegle);
    await expect(formulaire.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await formulaire.getByLabel("Nom de la règle").fill(nomModifie);
    await formulaire.getByLabel("Seuil (N)").fill("9");
    await formulaire.getByLabel("Appareil").selectOption({ label: "Les deux appareils" });
    await formulaire.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByRole("form", { name: "Modifier la règle" })).toHaveCount(0);
    await expect(regleV2).toContainText("Perd 9 places ou plus");
    await page.reload();
    await expect(regleV2).toContainText("Perd 9 places ou plus");
    await expect(regleV2).not.toContainText("ordinateur");
  });

  await etape("Désactiver la règle : l'interrupteur passe à « Inactive », persistant", async () => {
    await regleV2.getByRole("switch").click();
    await expect(regleV2.getByText("Inactive")).toBeVisible();
    await page.reload();
    await expect(regleV2.getByText("Inactive")).toBeVisible();
    await expect(regleV2.getByRole("switch")).not.toBeChecked();
  });

  await etape("Supprimer : annuler garde la règle, confirmer la supprime définitivement", async () => {
    await regleV2.getByRole("button", { name: `Supprimer la règle ${nomModifie}` }).click();
    const fenetre = page.getByRole("dialog", { name: "Supprimer cette règle ?" });
    await expect(fenetre).toContainText(nomModifie);
    await fenetre.getByRole("button", { name: "Annuler" }).click();
    await expect(regleV2).toBeVisible();

    await regleV2.getByRole("button", { name: `Supprimer la règle ${nomModifie}` }).click();
    await page.getByRole("dialog", { name: "Supprimer cette règle ?" }).getByRole("button", { name: "Supprimer la règle" }).click();
    await expect(regleV2).toHaveCount(0);
    await expect(page.getByText("Aucune règle personnalisée pour le moment.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Aucune règle personnalisée pour le moment.")).toBeVisible();
    await expect(page.getByText("0 sur 10 règles")).toBeVisible();
  });
});

test("alertes : cartes, filtres, vue / résolue / rouverte, tâche créée depuis une alerte, persistance", async ({ page, request }) => {
  const site = await etape("site de départ créé par l'API", () => creerSite(request));
  const url = `/seo/${site.id}/alertes`;
  const motCle = uniq("velo electrique").replace(/-/g, " ");
  const pageTarifs = `https://${site.domain}/tarifs`;
  const titreChute = `Chute de position : « ${motCle} »`;
  const titrePage = `Page en erreur : ${uniq("tarifs")}`;
  const titreTrafic = `Baisse du trafic ${uniq("semaine")}`;
  const carteChute = page.getByRole("article", { name: titreChute, exact: true });
  const cartePage = page.getByRole("article", { name: titrePage, exact: true });
  const carteTrafic = page.getByRole("article", { name: titreTrafic, exact: true });
  const compteur = (texte: string) => page.getByRole("status").filter({ hasText: `Sur le filtre courant : ${texte}` });
  /** Bouton d'action d'une carte : son nom accessible porte le titre de l'alerte (« Résoudre : <titre> »). */
  const bouton = (carte: typeof carteChute, action: string, titre: string) => carte.getByRole("button", { name: `${action} : ${titre}`, exact: true });
  /** Change le statut d'une carte et attend l'enregistrement (la liste change avant la réponse du serveur). */
  async function changerStatut(carte: typeof carteChute, action: string, titre: string) {
    const enregistre = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes(`/api/seo/${site.id}/alertes/`));
    await bouton(carte, action, titre).click();
    expect((await enregistre).ok()).toBe(true);
  }

  await etape("amorçage de 3 alertes dans la base de test (critique ouverte, à surveiller ouverte, information résolue)", async () => {
    amorcerAlertes(site.id, [
      {
        kind: "position_drop",
        title: titreChute,
        subject: motCle,
        severity: "critical",
        status: "OPEN",
        detail: { before: 4, after: 12, unit: "place", device: "mobile", keyword: motCle, note: "Relevé hebdomadaire des positions." },
      },
      { kind: "page_error", title: titrePage, subject: pageTarifs, severity: "warning", status: "OPEN", detail: { before: 200, after: 503, page: pageTarifs } },
      { kind: "traffic_drop", title: titreTrafic, subject: site.domain, severity: "info", status: "RESOLVED", detail: { before: 320, after: 180, unit: "clic" }, ilYaJours: 2 },
    ]);
  });

  await etape("liste par défaut (ouvertes, 30 jours) : les 2 alertes ouvertes, la critique en premier", async () => {
    await page.goto(url);
    await expect(carteChute).toBeVisible();
    await expect(cartePage).toBeVisible();
    await expect(carteTrafic).toHaveCount(0);
    await expect(compteur("2 ouvertes · 0 vue · 0 résolue")).toBeVisible();
    await expect(page.getByRole("article").first()).toHaveAccessibleName(titreChute);
    await expect(carteChute.getByText("Critique", { exact: true })).toBeVisible();
    await expect(carteChute.getByText("Chute de position", { exact: true })).toBeVisible();
    await expect(carteChute.getByText("Ouverte", { exact: true })).toBeVisible();
    await expect(cartePage.getByText("À surveiller", { exact: true })).toBeVisible();
    await expect(cartePage.getByText("Page importante en erreur", { exact: true })).toBeVisible();
  });

  await etape("carte : détail avant → après dépliable, lien vers l'objet concerné", async () => {
    await carteChute.getByRole("button", { name: "Voir le détail" }).click();
    const avantApres = carteChute.locator('[aria-label="Avant et après"]');
    await expect(avantApres).toContainText("4");
    await expect(avantApres).toContainText("12");
    await expect(carteChute).toContainText("Relevé hebdomadaire des positions.");
    await carteChute.getByRole("button", { name: "Masquer le détail" }).click();
    await expect(avantApres).toHaveCount(0);
    await expect(carteChute.getByRole("link", { name: "Voir les positions" })).toHaveAttribute("href", `/seo/${site.id}/positions/vue-ensemble`);
    await expect(cartePage.getByRole("link", { name: /Ouvrir la page/ })).toHaveAttribute("href", pageTarifs);
  });

  await etape("filtres : statut, type et gravité", async () => {
    await page.getByLabel("Statut").selectOption({ label: "Toutes" });
    await expect(carteTrafic).toBeVisible();
    await expect(compteur("2 ouvertes · 0 vue · 1 résolue")).toBeVisible();
    await expect(carteTrafic.getByText("Résolue", { exact: true })).toBeVisible();

    await page.getByLabel("Type").selectOption({ label: "Baisse du trafic" });
    await expect(carteTrafic).toBeVisible();
    await expect(carteChute).toHaveCount(0);
    await expect(cartePage).toHaveCount(0);
    await page.getByLabel("Type").selectOption({ label: "Tous" });

    await page.getByLabel("Gravité").selectOption({ label: "Critique" });
    await expect(carteChute).toBeVisible();
    await expect(cartePage).toHaveCount(0);
    await expect(carteTrafic).toHaveCount(0);
    await page.getByLabel("Gravité").selectOption({ label: "À surveiller" });
    await expect(cartePage).toBeVisible();
    await expect(carteChute).toHaveCount(0);
    await page.getByLabel("Gravité").selectOption({ label: "Toutes" });
    await page.getByLabel("Statut").selectOption({ label: "Ouvertes" });
    await expect(compteur("2 ouvertes · 0 vue · 0 résolue")).toBeVisible();
  });

  await etape("« Marquer comme vue » : l'alerte quitte les ouvertes, « Vue » après rechargement", async () => {
    await changerStatut(carteChute, "Marquer comme vue", titreChute);
    await expect(carteChute).toHaveCount(0);
    await expect(compteur("1 ouverte · 0 vue · 0 résolue")).toBeVisible();
    await page.reload();
    await expect(cartePage).toBeVisible();
    await expect(carteChute).toHaveCount(0);
    await page.getByLabel("Statut").selectOption({ label: "Vues" });
    await expect(carteChute.getByText("Vue", { exact: true })).toBeVisible();
    await expect(bouton(carteChute, "Rouvrir", titreChute)).toBeVisible();
    await expect(carteChute.getByRole("button", { name: /^Marquer comme vue/ })).toHaveCount(0);
  });

  await etape("« Résoudre » : l'alerte passe dans les résolues, persistant après rechargement", async () => {
    await changerStatut(carteChute, "Résoudre", titreChute);
    await expect(carteChute).toHaveCount(0);
    await page.reload();
    await page.getByLabel("Statut").selectOption({ label: "Résolues" });
    await expect(carteChute.getByText("Résolue", { exact: true })).toBeVisible();
    await expect(carteChute.getByText("Résolue automatiquement")).toHaveCount(0);
    await expect(carteTrafic).toBeVisible();
    await expect(compteur("0 ouverte · 0 vue · 2 résolues")).toBeVisible();
  });

  await etape("« Rouvrir » : l'alerte redevient ouverte, persistant après rechargement", async () => {
    await changerStatut(carteChute, "Rouvrir", titreChute);
    await expect(carteChute).toHaveCount(0);
    await page.reload();
    await expect(carteChute.getByText("Ouverte", { exact: true })).toBeVisible();
    await expect(bouton(carteChute, "Marquer comme vue", titreChute)).toBeVisible();
    await expect(compteur("2 ouvertes · 0 vue · 0 résolue")).toBeVisible();
  });

  const routeTache = `/api/seo/${site.id}/actions/taches/depuis-alerte`;

  await etape("« Créer une tâche » depuis une alerte : confirmation et lien vers le plan d'actions", async () => {
    const cree = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(routeTache));
    await bouton(cartePage, "Créer une tâche", titrePage).click();
    expect((await cree).status()).toBe(201);
    await expect(cartePage.getByRole("status").filter({ hasText: "Tâche créée." })).toBeVisible();
    await cartePage.getByRole("link", { name: "Ouvrir le plan d'actions" }).click();
    await page.waitForURL(new RegExp(`/seo/${site.id}/actions\\?onglet=taches$`));
  });

  const tache = page.getByRole("article").filter({ has: page.getByRole("heading", { name: titrePage, exact: true }) });

  await etape("la tâche apparaît dans l'onglet Tâches (titre de l'alerte, priorité déduite, origine « Alerte »), persistante", async () => {
    await expect(page.getByRole("tab", { name: "Tâches" })).toHaveAttribute("aria-selected", "true");
    await expect(tache).toHaveCount(1);
    await expect(tache.getByText("Priorité : Normale")).toBeVisible();
    await expect(tache.getByText("Alerte", { exact: true })).toBeVisible();
    await page.reload();
    await expect(tache).toHaveCount(1);
  });

  await etape("« Créer une tâche » une seconde fois ne crée pas de doublon", async () => {
    await page.goto(url);
    const deja = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes(routeTache));
    await bouton(cartePage, "Créer une tâche", titrePage).click();
    expect((await deja).status()).toBe(200);
    await expect(cartePage.getByRole("status").filter({ hasText: "Tâche créée." })).toBeVisible();
    await page.goto(`/seo/${site.id}/actions?onglet=taches`);
    await expect(tache).toHaveCount(1);
  });
});
