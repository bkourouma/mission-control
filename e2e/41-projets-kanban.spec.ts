import type { Page } from "@playwright/test";
import { attendreToast, etape, expect, test, uniq } from "./support";

// Projets, Kanban (dnd-kit), panneau « Claude » et suivi d'un run. Aucun relais ne tourne : un run reste « En attente ».

const colonne = (page: Page, nom: string) => page.getByRole("region", { name: `Colonne ${nom}` });
const carte = (page: Page, titre: string) => page.getByRole("button", { name: `Modifier la tâche : ${titre}`, exact: true });
const poignee = (page: Page, titre: string) => page.getByRole("button", { name: `Déplacer la tâche : ${titre}`, exact: true });
const carteDans = (page: Page, nomColonne: string, titre: string) => colonne(page, nomColonne).getByRole("button", { name: `Modifier la tâche : ${titre}`, exact: true });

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
      await expect(colonne(page, c).getByText("Glisse une tâche ici")).toBeVisible();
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
    const cible = await colonne(page, "Terminé").getByText("Glisse une tâche ici").boundingBox();
    if (!source || !cible) throw new Error("poignée ou colonne cible introuvable");
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(source.x + source.width / 2 + 12, source.y + source.height / 2 + 12, { steps: 5 });
    await page.mouse.move(cible.x + cible.width / 2, cible.y + cible.height / 2, { steps: 25 });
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
  });

  await etape("le filtre réduit les tâches affichées et désactive le déplacement", async () => {
    await page.getByRole("textbox", { name: "Filtrer les tâches" }).fill(t3);
    await expect(carte(page, t3)).toBeVisible();
    await expect(carte(page, t1)).toHaveCount(0);
    await expect(page.getByText("Filtre actif : le déplacement des tâches est désactivé")).toBeVisible();
    await page.getByRole("button", { name: "Effacer" }).click();
    await expect(carte(page, t1)).toBeVisible();
  });

  await etape("modification de C : renommer, bloquer avec un motif", async () => {
    await carte(page, t3).click();
    const dialogue = page.getByRole("dialog", { name: "Modifier la tâche" });
    await expect(dialogue.getByLabel("Titre")).toHaveValue(t3);
    await dialogue.getByLabel("Titre").fill(t3bis);
    await dialogue.getByLabel("Colonne").selectOption({ label: "Bloqué" });
    await dialogue.getByLabel("Qu'est-ce qui bloque ?").fill(motif);
    await dialogue.getByRole("button", { name: "Enregistrer" }).click();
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

  await etape("suppression de C avec confirmation (« Non » annule, « Oui » supprime)", async () => {
    await carte(page, t3bis).click();
    const dialogue = page.getByRole("dialog", { name: "Modifier la tâche" });
    await dialogue.getByRole("button", { name: "Supprimer" }).click();
    await expect(dialogue.getByText("Supprimer ?")).toBeVisible();
    await dialogue.getByRole("button", { name: "Non" }).click();
    await expect(dialogue.getByText("Supprimer ?")).toBeHidden();
    await dialogue.getByRole("button", { name: "Supprimer" }).click();
    await dialogue.getByRole("button", { name: "Oui" }).click();
    await attendreToast(page, "Tâche supprimée");
    await expect(carte(page, t3bis)).toHaveCount(0);
    await page.reload();
    await expect(carte(page, t1)).toBeVisible();
    await expect(carte(page, t3bis)).toHaveCount(0);
    await expect(page.getByText("1 bloquée")).toBeVisible();
  });

  await etape("modification du projet puis suppression avec confirmation", async () => {
    await page.getByRole("button", { name: "Modifier", exact: true }).click();
    const dialogue = page.getByRole("dialog", { name: "Modifier le projet" });
    await dialogue.getByLabel("Nom").fill(`${nom} v2`);
    await dialogue.getByLabel("État").selectOption({ label: "En pause" });
    await dialogue.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Projet mis à jour");
    await expect(page.locator("h1")).toContainText(`${nom} v2`);
    await expect(page.locator("h1")).toContainText("En pause");
    await page.reload();
    await expect(page.locator("h1")).toContainText(`${nom} v2`);

    await page.getByRole("button", { name: "Modifier", exact: true }).click();
    const d2 = page.getByRole("dialog", { name: "Modifier le projet" });
    await d2.getByRole("button", { name: "Supprimer" }).click();
    await expect(d2.getByText("Supprimer avec toutes ses tâches ?")).toBeVisible();
    await d2.getByRole("button", { name: "Oui, supprimer" }).click();
    await attendreToast(page, `Projet « ${nom} v2 » supprimé`);
    await expect(page).toHaveURL(/\/projects$/);
    await unSeulH1(page, "Projets");
    await expect(page.getByRole("link", { name: new RegExp(nom) })).toHaveCount(0);
  });

  await etape("ouvrir un projet supprimé affiche un message clair avec un lien de retour", async () => {
    await page.goto(urlProjet);
    await expect(page.getByRole("heading", { name: "Projet introuvable" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Retour aux projets/ })).toBeVisible();
    await unSeulH1(page, "Projet introuvable");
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

  await etape("arrêt du run : confirmation (« Non » annule), puis état « Arrêté »", async () => {
    await page.getByRole("button", { name: "Arrêter", exact: true }).click();
    await expect(page.getByText("Arrêter Claude ?")).toBeVisible();
    await page.getByRole("button", { name: "Non" }).click();
    await expect(page.getByText("Arrêter Claude ?")).toBeHidden();
    await page.getByRole("button", { name: "Arrêter", exact: true }).click();
    await page.getByRole("button", { name: "Oui, arrêter" }).click();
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
    await expect(page.getByRole("heading", { name: "Run introuvable" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Retour aux projets/ })).toBeVisible();
    await unSeulH1(page, "Run introuvable");
  });
});
