import type { Page } from "@playwright/test";
import { attendreToast, etape, expect, test, uniq } from "./support";

// Projets, Kanban (dnd-kit), panneau « Claude » et suivi d'un run. Aucun relais ne tourne : un run reste « En attente ».

const colonne = (page: Page, nom: string) => page.getByRole("region", { name: `Colonne ${nom}` });
const carte = (page: Page, titre: string) => page.getByRole("button", { name: `Modifier la tâche : ${titre}`, exact: true });
const poignee = (page: Page, titre: string) => page.getByRole("button", { name: `Déplacer la tâche : ${titre}`, exact: true });
const carteDans = (page: Page, nomColonne: string, titre: string) => colonne(page, nomColonne).getByRole("button", { name: `Modifier la tâche : ${titre}`, exact: true });
/** État vide d'une colonne sans filtre (src/components/projects/kanban-board.tsx). */
const COLONNE_VIDE = "Aucune tâche pour l'instant. Glisse-en une ici ou ajoute-la ci-dessous.";
/** État vide d'une colonne quand un filtre est actif. */
const COLONNE_VIDE_FILTRE = "Aucune tâche ne correspond au filtre";

/** Un seul h1, et il porte le texte attendu. */
async function unSeulH1(page: Page, texte: string | RegExp) {
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator("h1")).toContainText(texte);
}

/** Saisit la poignée (Espace), la pousse d'une colonne vers la droite, vérifie l'aperçu en direct, puis la dépose (Espace). */
async function deplacerAuClavier(page: Page, titre: string, colonneCible: string) {
  await poignee(page, titre).focus();
  await page.keyboard.press("Space");
  await expect(page.locator("[aria-live]").filter({ hasText: "est au-dessus de" }).first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(carteDans(page, colonneCible, titre)).toBeVisible(); // aperçu : la tâche apparaît dans la colonne visée avant le dépôt
  await page.keyboard.press("Space");
}

/** Ajoute une tâche par l'ajout rapide d'une colonne. */
async function ajoutRapide(page: Page, nomColonne: string, titre: string) {
  const col = colonne(page, nomColonne);
  const champ = col.getByRole("textbox", { name: "Titre de la nouvelle tâche" });
  if (!(await champ.isVisible())) await col.getByRole("button", { name: "Ajouter une tâche" }).click();
  await champ.fill(titre);
  await champ.press("Enter");
  await expect(carteDans(page, nomColonne, titre)).toBeVisible();
}

test("projets : états vides, validation, création, listing et fiche", async ({ page }) => {
  const nom = uniq("Projet");
  const depot = `${uniq("e2e")}/depot-test`;

  await etape("état vide compréhensible (liste simulée vide)", async () => {
    await page.route("**/api/projects", (route) => (route.request().method() === "GET" ? route.fulfill({ json: [] }) : route.continue()));
    await page.goto("/projects");
    await unSeulH1(page, "Projets");
    await expect(page.getByRole("heading", { name: "Crée ton premier projet" })).toBeVisible();
    await expect(page.getByText("Un projet = un tableau Kanban")).toBeVisible();
    await page.unroute("**/api/projects");
  });

  await etape("le formulaire refuse un nom vide avec un message clair", async () => {
    await page.goto("/projects");
    await unSeulH1(page, "Projets");
    await page.getByRole("button", { name: "Nouveau projet" }).first().click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await expect(dialogue).toBeVisible();
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await expect(dialogue.getByRole("alert")).toHaveText("Donne un nom au projet");
    await expect(dialogue).toBeVisible();
  });

  await etape("un dépôt invalide est refusé avec un message explicite", async () => {
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialogue.getByLabel("Nom").fill(nom);
    await dialogue.getByLabel("Dépôts GitHub (facultatif)").fill("pas-un-depot");
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await expect(dialogue.getByRole("alert")).toContainText("Dépôt invalide");
    await expect(dialogue).toBeVisible();
  });

  await etape("création valide : toast puis ouverture de la fiche", async () => {
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialogue.getByLabel("Dépôts GitHub (facultatif)").fill(depot);
    await dialogue.getByLabel("Description (facultatif)").fill("Projet de test de bout en bout");
    await dialogue.getByRole("radio", { name: "Vert", exact: true }).click();
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await attendreToast(page, `Projet « ${nom} » créé`);
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await unSeulH1(page, nom);
  });

  await etape("le nouveau tableau montre quatre colonnes vides explicites", async () => {
    for (const c of ["À faire", "En cours", "Bloqué", "Terminé"]) {
      await expect(colonne(page, c)).toBeVisible();
      await expect(colonne(page, c).getByText(COLONNE_VIDE, { exact: true })).toBeVisible();
    }
    await expect(page.getByText("0 tâche")).toBeVisible();
  });

  await etape("le projet est listé sur /projects, et la carte ouvre la fiche", async () => {
    await page.goto("/projects");
    await unSeulH1(page, "Projets");
    const lien = page.getByRole("link", { name: new RegExp(nom) });
    await expect(lien).toBeVisible();
    await expect(lien).toContainText("Aucune tâche");
    await lien.click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await unSeulH1(page, nom);
  });
});

test("kanban : créer, déplacer (clavier et souris), persister, modifier, supprimer", async ({ page }) => {
  const nom = uniq("Kanban");
  const t1 = uniq("Tâche A");
  const t2 = uniq("Tâche B");
  const t3 = uniq("Tâche C");
  const t3bis = `${t3} modifiée`;
  const tEnCours = uniq("Tâche déjà en cours");
  const motif = "En attente de l'accès API";

  await etape("création d'un projet par l'interface", async () => {
    await page.goto("/projects");
    await page.getByRole("button", { name: "Nouveau projet" }).first().click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialogue.getByLabel("Nom").fill(nom);
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await unSeulH1(page, nom);
  });
  const urlProjet = page.url();

  await etape("ajout rapide de deux tâches dans « À faire »", async () => {
    await ajoutRapide(page, "À faire", t1);
    await ajoutRapide(page, "À faire", t2);
  });

  await etape("une tâche est ajoutée directement dans « En cours »", async () => {
    await ajoutRapide(page, "En cours", tEnCours);
    await colonne(page, "En cours").getByRole("button", { name: "Fermer" }).click();
  });

  await etape("l'ajout rapide n'accepte pas un titre vide (bouton inactif)", async () => {
    const col = colonne(page, "À faire");
    await expect(col.getByRole("button", { name: "Ajouter", exact: true })).toBeDisabled();
    await col.getByRole("button", { name: "Fermer" }).click();
  });

  await etape("nouvelle tâche par le formulaire : validation puis création", async () => {
    await page.getByRole("button", { name: "Nouvelle tâche" }).click();
    const dialogue = page.getByRole("dialog", { name: "Nouvelle tâche" });
    await dialogue.getByRole("button", { name: "Créer", exact: true }).click();
    await expect(dialogue.getByRole("alert")).toHaveText("Donne un titre à la tâche");
    await dialogue.getByLabel("Titre").fill(t3);
    await dialogue.getByLabel("Détails (facultatif)").fill("Détails de la tâche C");
    await dialogue.getByLabel("Priorité").selectOption({ index: 2 });
    await dialogue.getByRole("button", { name: "Créer", exact: true }).click();
    await attendreToast(page, "Tâche créée");
    await expect(carte(page, t3)).toBeVisible();
    await expect(colonne(page, "À faire")).toContainText("Détails de la tâche C");
    // Échéance laissée vide : aucune date affichée (régression : null devenait le 1er janvier 1970, « en retard »).
    await expect(colonne(page, "À faire")).not.toContainText("en retard");
  });

  await etape("déplacement au clavier : A passe dans « En cours »", async () => {
    const reponse = page.waitForResponse((r) => /\/api\/cards\/[^/]+\/move$/.test(r.url()) && r.request().method() === "POST");
    await deplacerAuClavier(page, t1, "En cours");
    expect((await reponse).status()).toBe(200);
    await expect(carteDans(page, "En cours", t1)).toBeVisible();
    await expect(carteDans(page, "À faire", t1)).toHaveCount(0);
  });

  await etape("déplacement au clavier vers une colonne vide : « En cours » vers « Bloqué »", async () => {
    const reponse = page.waitForResponse((r) => /\/api\/cards\/[^/]+\/move$/.test(r.url()) && r.request().method() === "POST");
    await deplacerAuClavier(page, tEnCours, "Bloqué");
    expect((await reponse).status()).toBe(200);
    await expect(carteDans(page, "Bloqué", tEnCours)).toBeVisible();
  });

  await etape("déplacement à la souris : B passe dans « Terminé »", async () => {
    const reponse = page.waitForResponse((r) => /\/api\/cards\/[^/]+\/move$/.test(r.url()) && r.request().method() === "POST");
    const source = await poignee(page, t2).boundingBox();
    const cible = await colonne(page, "Terminé").getByText(COLONNE_VIDE, { exact: true }).boundingBox();
    if (!source || !cible) throw new Error("poignée ou colonne cible introuvable");
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2 + 12, { steps: 5 });
    await page.mouse.move(cible.x + cible.width / 2, cible.y + cible.height / 2, { steps: 25 });
    // Pendant le glisser : la copie qui suit la souris (DragOverlay) reste droite, sans inclinaison (ni classe rotate-*,
    // ni rotation calculée sur la carte ou sur l'enveloppe positionnée par dnd-kit).
    const apercu = page.locator("div.cursor-grabbing").filter({ has: page.getByRole("button", { name: `Modifier la tâche : ${t2}`, exact: true }) });
    await expect(apercu).toHaveCount(1);
    await expect(apercu).not.toHaveClass(/(^|\s)-?rotate-/);
    const droite = await apercu.evaluate((el) =>
      [el, el.parentElement].every((n) => {
        if (!n) return true;
        const s = getComputedStyle(n);
        if (s.rotate && s.rotate !== "none" && s.rotate !== "0deg") return false;
        if (s.transform === "none") return true;
        // Termes de cisaillement / rotation de la matrice : nuls pour une simple translation ou mise à l'échelle.
        const m = /^matrix(3d)?\(([^)]+)\)$/.exec(s.transform);
        if (!m) return false;
        const v = m[2].split(",").map(Number);
        return m[1] ? v[1] === 0 && v[4] === 0 : v[1] === 0 && v[2] === 0;
      }),
    );
    expect(droite, "la carte glissée n'est pas inclinée").toBe(true);
    await page.mouse.up();
    expect((await reponse).status()).toBe(200);
    await expect(carteDans(page, "Terminé", t2)).toBeVisible();
  });

  await etape("les déplacements persistent après rechargement", async () => {
    await page.reload();
    await unSeulH1(page, nom);
    await expect(carteDans(page, "En cours", t1)).toBeVisible();
    await expect(carteDans(page, "Terminé", t2)).toBeVisible();
    await expect(carteDans(page, "À faire", t3)).toBeVisible();
    // La progression reflète 1 tâche terminée sur 4.
    await expect(page.getByRole("progressbar", { name: "Avancement du projet" })).toHaveAttribute("aria-valuenow", "25");
    // Aucune tâche n'a d'échéance : le compteur « N en retard » est absent (donnée relue depuis la base).
    await expect(page.getByText(/\d+ en retard/)).toHaveCount(0);
  });

  await etape("le filtre réduit les tâches affichées et désactive le déplacement", async () => {
    await page.getByRole("searchbox", { name: "Filtrer les tâches" }).fill(t3); // champ type="search"
    await expect(carte(page, t3)).toBeVisible();
    await expect(carte(page, t1)).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Filtre actif : le déplacement des tâches est désactivé" })).toBeVisible();
    // Une colonne sans tâche correspondante le dit (et ne propose plus d'y glisser une tâche).
    await expect(colonne(page, "Terminé").getByText(COLONNE_VIDE_FILTRE, { exact: true })).toBeVisible();
    await expect(page.getByText(COLONNE_VIDE, { exact: true })).toHaveCount(0);
    await expect(poignee(page, t3)).toHaveCount(0);
    await page.getByRole("button", { name: "Effacer les filtres", exact: true }).click();
    await expect(carte(page, t1)).toBeVisible();
    await expect(poignee(page, t1)).toBeVisible();
  });

  await etape("modification de C : renommer, bloquer avec un motif", async () => {
    await carte(page, t3).click();
    const dialogue = page.getByRole("dialog", { name: "Modifier la tâche" });
    await expect(dialogue.getByLabel("Titre")).toHaveValue(t3);
    await dialogue.getByLabel("Titre").fill(t3bis);
    await dialogue.getByLabel("Colonne").selectOption({ label: "Bloqué" });
    await dialogue.getByLabel("Qu'est-ce qui bloque ?").fill(motif);
    await dialogue.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Tâche enregistrée");
    await expect(dialogue).toBeHidden();
    await expect(carteDans(page, "Bloqué", t3bis)).toBeVisible();
    await expect(colonne(page, "Bloqué")).toContainText(motif);
  });

  await etape("la modification persiste après rechargement", async () => {
    await page.reload();
    await expect(carteDans(page, "Bloqué", t3bis)).toBeVisible();
    await expect(colonne(page, "Bloqué")).toContainText(motif);
    await expect(page.getByText("2 bloquées")).toBeVisible(); // C (avec motif) et la tâche poussée au clavier
    await expect(colonne(page, "Bloqué")).toContainText("Bloqué (motif non précisé)");
  });

  await etape("suppression de C avec confirmation (« Non, garder » annule, « Oui, supprimer » supprime)", async () => {
    await carte(page, t3bis).click();
    const dialogue = page.getByRole("dialog", { name: "Modifier la tâche" });
    const confirmation = dialogue.getByRole("alertdialog", { name: "Confirmer la suppression de la tâche" });
    await dialogue.getByRole("button", { name: "Supprimer", exact: true }).click();
    await expect(confirmation).toContainText("Supprimer cette tâche définitivement ?");
    await expect(confirmation.getByRole("button", { name: "Oui, supprimer", exact: true })).toBeFocused();
    await confirmation.getByRole("button", { name: "Non, garder", exact: true }).click();
    await expect(confirmation).toBeHidden();
    await dialogue.getByRole("button", { name: "Supprimer", exact: true }).click();
    await confirmation.getByRole("button", { name: "Oui, supprimer", exact: true }).click();
    await attendreToast(page, "Tâche supprimée");
    await expect(carte(page, t3bis)).toHaveCount(0);
    await page.reload();
    await expect(carte(page, t1)).toBeVisible();
    await expect(carte(page, t3bis)).toHaveCount(0);
    await expect(page.getByText("1 bloquée")).toBeVisible();
  });

  await etape("modification du projet puis suppression avec confirmation", async () => {
    await page.getByRole("button", { name: "Modifier le projet", exact: true }).click();
    const dialogue = page.getByRole("dialog", { name: "Modifier le projet" });
    await dialogue.getByLabel("Nom").fill(`${nom} v2`);
    await dialogue.getByLabel("État").selectOption({ label: "En pause" });
    await dialogue.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Projet mis à jour");
    await expect(page.locator("h1")).toContainText(`${nom} v2`);
    await expect(page.locator("h1")).toContainText("En pause");
    await page.reload();
    await expect(page.locator("h1")).toContainText(`${nom} v2`);

    await page.getByRole("button", { name: "Modifier le projet", exact: true }).click();
    const d2 = page.getByRole("dialog", { name: "Modifier le projet" });
    const confirmation = d2.getByRole("alertdialog", { name: "Confirmer la suppression du projet" });
    await d2.getByRole("button", { name: "Supprimer", exact: true }).click();
    await expect(confirmation).toContainText("Supprimer ce projet et toutes ses tâches, définitivement ?");
    await confirmation.getByRole("button", { name: "Non, garder", exact: true }).click();
    await expect(confirmation).toBeHidden();
    await d2.getByRole("button", { name: "Supprimer", exact: true }).click();
    await confirmation.getByRole("button", { name: "Oui, supprimer", exact: true }).click();
    await attendreToast(page, `Projet « ${nom} v2 » supprimé`);
    await expect(page).toHaveURL(/\/projects$/);
    await unSeulH1(page, "Projets");
    await expect(page.getByRole("link", { name: new RegExp(nom) })).toHaveCount(0);
  });

  await etape("ouvrir un projet supprimé (404) affiche « Projet introuvable » avec un lien de retour, sans « Réessayer »", async () => {
    await page.goto(urlProjet);
    const alerte = page.getByRole("alert").filter({ has: page.getByRole("heading", { name: "Projet introuvable", exact: true }) });
    await expect(alerte).toBeVisible();
    // Le texte sous le titre explique, il ne répète pas « Projet introuvable ».
    await expect(alerte.getByText("Il a peut-être été supprimé.", { exact: true })).toBeVisible();
    await expect(alerte.getByText("Projet introuvable", { exact: false })).toHaveCount(1);
    await expect(alerte.getByRole("link", { name: /Retour aux projets/ })).toBeVisible();
    await expect(alerte.getByRole("button", { name: "Réessayer" })).toHaveCount(0);
    await unSeulH1(page, "Projet introuvable");
  });
});

test("kanban : un échec de chargement (autre qu'un 404) propose « Réessayer », pas « Projet introuvable »", async ({ page }) => {
  const nom = uniq("Projet erreur");
  await etape("création d'un projet par l'interface", async () => {
    await page.goto("/projects");
    await page.getByRole("button", { name: "Nouveau projet" }).first().click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialogue.getByLabel("Nom").fill(nom);
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await unSeulH1(page, nom);
  });
  const idProjet = new URL(page.url()).pathname.split("/").pop()!;
  const api = `**/api/projects/${idProjet}`;

  await etape("le serveur refuse la lecture (403 simulé) : titre d'échec, message et « Réessayer »", async () => {
    // 403 et non 5xx : le garde-fou refuse toute réponse >= 500, même simulée. Le cas testé est « erreur autre que 404 ».
    await page.route(api, (route) =>
      route.request().method() === "GET" ? route.fulfill({ status: 403, json: { error: "Accès refusé (simulé par le test)" } }) : route.continue(),
    );
    await page.reload();
    const alerte = page.getByRole("alert").filter({ has: page.getByRole("heading", { name: "Impossible de charger le projet", exact: true }) });
    await expect(alerte).toBeVisible();
    await expect(alerte).toContainText("Accès refusé (simulé par le test)");
    await expect(page.getByRole("heading", { name: "Projet introuvable" })).toHaveCount(0);
    await expect(alerte.getByRole("link", { name: /Retour aux projets/ })).toBeVisible();
    await unSeulH1(page, "Impossible de charger le projet");
  });

  await etape("« Réessayer » recharge le projet une fois le serveur rétabli", async () => {
    await page.unroute(api);
    const reponse = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/projects/${idProjet}` && r.request().method() === "GET");
    await page.getByRole("button", { name: "Réessayer", exact: true }).click();
    expect((await reponse).status()).toBe(200);
    await unSeulH1(page, nom);
    await expect(colonne(page, "À faire")).toBeVisible();
  });

  await etape("nettoyage : suppression du projet par l'API", async () => {
    expect((await page.request.delete(`/api/projects/${idProjet}`)).ok()).toBe(true);
  });
});

test("claude : panneau, création d'un run en file, suivi et arrêt", async ({ page }) => {
  const sansDepot = uniq("SansDepot");
  const avecDepot = uniq("AvecDepot");
  const depot = `${uniq("e2e")}/depot-claude`;
  const titreRun = uniq("Corriger le bouton");

  await etape("projet sans dépôt : le bouton est inactif et la raison expliquée", async () => {
    await page.goto("/projects");
    await page.getByRole("button", { name: "Nouveau projet" }).first().click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialogue.getByLabel("Nom").fill(sansDepot);
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await expect(page.getByRole("button", { name: "Confier à Claude" })).toBeDisabled();
    await expect(page.getByText("Relie un dépôt GitHub au projet")).toBeVisible();
  });

  await etape("projet avec dépôt : le panneau est actif, état vide explicite", async () => {
    await page.goto("/projects");
    await page.getByRole("button", { name: "Nouveau projet" }).first().click();
    const dialogue = page.getByRole("dialog", { name: "Nouveau projet" });
    await dialogue.getByLabel("Nom").fill(avecDepot);
    await dialogue.getByLabel("Dépôts GitHub (facultatif)").fill(depot);
    await dialogue.getByRole("button", { name: "Créer le projet" }).click();
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await expect(page.getByRole("region", { name: "Claude" })).toBeVisible();
    await expect(page.getByText("Rien confié à Claude pour l'instant.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confier à Claude" })).toBeEnabled();
  });
  const urlProjet = page.url();

  await etape("validations du formulaire « Confier à Claude »", async () => {
    await page.getByRole("button", { name: "Confier à Claude" }).click();
    const dialogue = page.getByRole("dialog", { name: "Confier à Claude" });
    await dialogue.getByRole("button", { name: "Lancer" }).click();
    await expect(dialogue.getByRole("alert")).toHaveText("Donne un titre à l'issue.");
    await dialogue.getByRole("button", { name: "Issue existante" }).click();
    await dialogue.getByRole("button", { name: "Lancer" }).click();
    await expect(dialogue.getByRole("alert")).toContainText("Indique le numéro de l'issue");
    await dialogue.getByLabel("Numéro de l'issue").fill("abc");
    await dialogue.getByRole("button", { name: "Lancer" }).click();
    await expect(dialogue.getByRole("alert")).toContainText("Indique le numéro de l'issue");
    await dialogue.getByRole("button", { name: "Nouvelle issue" }).click();
  });

  await etape("création du run : toast, redirection, statut « En attente »", async () => {
    const dialogue = page.getByRole("dialog", { name: "Confier à Claude" });
    await dialogue.getByLabel("Titre de l'issue").fill(titreRun);
    await dialogue.getByLabel("Description (facultatif)").fill("Le bouton Enregistrer ne répond plus.");
    await dialogue.getByRole("button", { name: "Lancer" }).click();
    await attendreToast(page, "Demande déposée");
    await expect(page).toHaveURL(/\/runs\/[^/]+$/);
    await unSeulH1(page, titreRun);
    await expect(page.getByText("En attente", { exact: true })).toBeVisible();
    await expect(page.getByText("le relais du VPS (OpenClaw) n'a pas encore pris cette demande")).toBeVisible();
    await expect(page.getByText("Aucun événement enregistré.").or(page.getByText("Rien à afficher pour l'instant…"))).toBeVisible();
  });
  const urlRun = page.url();

  await etape("la consigne donnée à Claude est consultable", async () => {
    await page.getByText("Consigne donnée à Claude").click();
    await expect(page.getByText("Le bouton Enregistrer ne répond plus.")).toBeVisible();
  });

  await etape("la page du run se recharge avec les mêmes informations", async () => {
    await page.reload();
    await unSeulH1(page, titreRun);
    await expect(page.getByText("En attente", { exact: true })).toBeVisible();
  });

  await etape("arrêt du run : confirmation (« Non, continuer » annule), puis état « Arrêté »", async () => {
    const confirmation = page.getByRole("group", { name: "Confirmer l'arrêt de Claude" });
    await page.getByRole("button", { name: "Arrêter", exact: true }).click();
    await expect(confirmation).toContainText("Arrêter Claude ?");
    await expect(confirmation.getByRole("button", { name: "Oui, arrêter", exact: true })).toBeFocused();
    await confirmation.getByRole("button", { name: "Non, continuer", exact: true }).click();
    await expect(page.getByText("Arrêter Claude ?")).toBeHidden();
    await page.getByRole("button", { name: "Arrêter", exact: true }).click();
    await confirmation.getByRole("button", { name: "Oui, arrêter", exact: true }).click();
    await attendreToast(page, "Run arrêté");
    await expect(page.getByText("Arrêté", { exact: true })).toBeVisible();
    await expect(page.getByText("En attente", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Arrêter", exact: true })).toHaveCount(0);
    await expect(page.getByText("le relais du VPS (OpenClaw)")).toHaveCount(0);
  });

  await etape("l'arrêt persiste après rechargement", async () => {
    await page.goto(urlRun);
    await unSeulH1(page, titreRun);
    await expect(page.getByText("Arrêté", { exact: true })).toBeVisible();
  });

  await etape("le lien de retour ramène au projet, dont le panneau liste le run arrêté", async () => {
    await page.getByRole("link", { name: new RegExp(avecDepot) }).first().click();
    await expect(page).toHaveURL(urlProjet);
    const lien = page.getByRole("region", { name: "Claude" }).getByRole("link", { name: new RegExp(titreRun) });
    await expect(lien).toBeVisible();
    await expect(lien).toContainText("Arrêté");
    await lien.click();
    await expect(page).toHaveURL(urlRun);
    await unSeulH1(page, titreRun);
  });

  await etape("un run inexistant affiche un message clair avec un lien de retour", async () => {
    await page.goto("/runs/inexistant-e2e");
    const alerte = page.getByRole("alert").filter({ has: page.getByRole("heading", { name: "Run introuvable", exact: true }) });
    await expect(alerte).toBeVisible();
    await expect(alerte.getByRole("link", { name: /Retour aux projets/ })).toBeVisible();
    await unSeulH1(page, "Run introuvable");
  });
});
