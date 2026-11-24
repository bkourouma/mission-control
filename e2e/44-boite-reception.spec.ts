import type { Page } from "@playwright/test";
import { attendreToast, etape, expect, test } from "./support";
import { clearDemo, seedDemo } from "./support/seed";

// Parcours e2e « boîte globale » (/inbox) avec les comptes de démonstration de scripts/seed-demo.ts.
// Aucun réseau : les comptes démo passent par DemoProvider (lu / archive purement locaux) et leurs réponses sont
// SIMULÉES par src/lib/email/send.ts (`simulated: true`, aucun SMTP ni API Gmail).

const liste = (page: Page) => page.getByRole("region", { name: "Liste des emails" });
const lecture = (page: Page) => page.getByRole("region", { name: "Lecture" });
const lignes = (page: Page) => liste(page).locator("[data-email-id]");
const ligne = (page: Page, objet: string) => lignes(page).filter({ hasText: objet });
/** Pastille « Non lu » d'une ligne (absente quand le message est lu). */
const pastilleNonLu = (page: Page, objet: string) => ligne(page, objet).getByRole("img", { name: "Non lu" });

async function ouvrirBoite(page: Page) {
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { name: "Boîte globale", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
}

async function ouvrirMessage(page: Page, objet: string) {
  await ligne(page, objet).getByRole("button").first().click();
  await expect(lecture(page).getByRole("heading", { name: objet, level: 2 })).toBeVisible();
}

const filtreStatut = (page: Page, nom: string | RegExp) =>
  page.getByRole("group", { name: "Filtrer par statut" }).getByRole("button", { name: nom, exact: typeof nom === "string" });
const filtreCompte = (page: Page, nom: string | RegExp) => page.getByRole("group", { name: "Filtrer par compte" }).getByRole("button", { name: nom });

test.describe.configure({ mode: "serial" });

test("boîte globale vide : aucun compte connecté, l'écran l'explique et mène aux comptes", async ({ page }) => {
  await etape("base sans données de démonstration", async () => clearDemo());

  await etape("/inbox affiche un état vide compréhensible", async () => {
    await ouvrirBoite(page);
    // Délai large : première visite de GET /api/emails, compilée à la demande par next dev (22,6 s mesurées sous charge).
    await expect(liste(page).getByText("Aucun compte connecté")).toBeVisible({ timeout: 60_000 });
    await expect(liste(page).getByText("Ajoute un compte Gmail ou IMAP pour voir tous tes emails au même endroit.")).toBeVisible();
    await expect(lecture(page).getByText("Sélectionne un message pour le lire.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Synchroniser tous les comptes" })).toBeDisabled();
  });

  await etape("le lien « Ajouter un compte » ouvre /accounts", async () => {
    await liste(page).getByRole("link", { name: "Ajouter un compte" }).click();
    await expect(page).toHaveURL(/\/accounts$/);
    await expect(page.getByRole("heading", { name: "Comptes email", level: 1 })).toBeVisible();
  });
});

test("boîte globale : lecture, filtres, recherche, lu/non lu, suivi, archive, réponse simulée, tâche Kanban", async ({ page }) => {
  await etape("amorçage : 3 comptes démo et 15 e-mails", async () => seedDemo());

  await etape("la liste montre les 15 e-mails des 3 comptes, les non lus sont signalés", async () => {
    await ouvrirBoite(page);
    await expect(lignes(page)).toHaveCount(15);
    await expect(liste(page).getByText("15 messages")).toBeVisible();
    for (const compte of ["Gmail Pro", "Gmail Perso", "IMAP Entreprise"]) await expect(filtreCompte(page, new RegExp(compte))).toBeVisible();
    await expect(pastilleNonLu(page, "URGENT : validation du devis avant demain midi")).toBeVisible();
  });

  await etape("synchroniser des comptes démo : aucun réseau, l'écran confirme", async () => {
    await page.getByRole("button", { name: "Synchroniser tous les comptes" }).click();
    await attendreToast(page, "Tout est à jour");
    await expect(lignes(page)).toHaveCount(15);
  });

  await etape("ouvrir un message non lu : contenu affiché, puis passe en « lu »", async () => {
    await ouvrirMessage(page, "URGENT : validation du devis avant demain midi");
    await expect(lecture(page).getByText(/Bonjour,\s+Le client attend notre retour sur le devis 2026-118/)).toBeVisible();
    await expect(lecture(page).getByText("awa.diallo@client-export.com")).toBeVisible();
    await expect(pastilleNonLu(page, "URGENT : validation du devis avant demain midi")).toHaveCount(0);
  });

  await etape("après rechargement, le message reste lu", async () => {
    await ouvrirBoite(page);
    await expect(lignes(page)).toHaveCount(15);
    await expect(pastilleNonLu(page, "URGENT : validation du devis avant demain midi")).toHaveCount(0);
  });

  await etape("marquer comme non lu depuis le volet de lecture : le message reste non lu", async () => {
    // Horloge contrôlée (elle s'écoule normalement) : `runFor` avance le temps sans attente arbitraire, pour prouver
    // que le marquage automatique « lu à l'ouverture » (1,2 s) ne revient pas annuler le choix de l'utilisateur.
    await page.clock.install();
    await ouvrirBoite(page);
    await ouvrirMessage(page, "URGENT : validation du devis avant demain midi");
    const patchNonLu = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/emails/"));
    await lecture(page).getByRole("button", { name: "Marquer comme non lu" }).click();
    expect((await patchNonLu).status()).toBe(200);
    await expect(pastilleNonLu(page, "URGENT : validation du devis avant demain midi")).toBeVisible();
    await expect(lecture(page).getByRole("button", { name: "Marquer comme lu" })).toBeVisible();
    await page.clock.runFor(5_000);
    await expect(lecture(page).getByRole("button", { name: "Marquer comme lu" })).toBeVisible();
    await ouvrirBoite(page);
    await expect(pastilleNonLu(page, "URGENT : validation du devis avant demain midi")).toBeVisible();
  });

  await etape("recherche : « Stripe » ne garde que l'e-mail correspondant, « Réinitialiser » rend tout", async () => {
    const recherche = page.getByLabel("Rechercher dans les emails (raccourci : /)", { exact: true });
    await recherche.fill("Stripe");
    await expect(lignes(page)).toHaveCount(1);
    await expect(ligne(page, "Échec du paiement de votre abonnement")).toBeVisible();
    await recherche.fill("zzz-aucun-resultat");
    await expect(liste(page).getByText("Aucun message ne correspond")).toBeVisible();
    // Master : « Réinitialiser les filtres », dans la barre d'outils ET dans l'état vide de la liste ; on prend celui de l'état vide.
    await expect(page.getByRole("button", { name: "Réinitialiser les filtres", exact: true })).toHaveCount(2);
    await liste(page).getByRole("button", { name: "Réinitialiser les filtres", exact: true }).click();
    await expect(recherche).toHaveValue("");
    await expect(page.getByRole("button", { name: "Réinitialiser les filtres", exact: true })).toHaveCount(0);
    await expect(lignes(page)).toHaveCount(15);
  });

  await etape("filtre par compte : « IMAP Entreprise » n'affiche que ses 5 e-mails", async () => {
    const chip = filtreCompte(page, /IMAP Entreprise/);
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(lignes(page)).toHaveCount(5);
    await expect(ligne(page, "Incident : le serveur prod-01 est indisponible")).toBeVisible();
    await expect(ligne(page, "Tu es dispo samedi ?")).toHaveCount(0);
    await chip.click();
    await expect(lignes(page)).toHaveCount(15);
  });

  await etape("filtre par statut : « Lus » et « Non lus » se partagent la boîte", async () => {
    await filtreStatut(page, "Non lus").click();
    await expect(pastilleNonLu(page, "URGENT : validation du devis avant demain midi")).toBeVisible();
    const nonLus = await lignes(page).count();
    expect(nonLus).toBeGreaterThan(0);
    await expect(liste(page).getByRole("img", { name: "Non lu" })).toHaveCount(nonLus);
    await filtreStatut(page, "Lus").click();
    await expect(liste(page).getByRole("img", { name: "Non lu" })).toHaveCount(0);
    await expect(lignes(page)).toHaveCount(15 - nonLus);
    await filtreStatut(page, "Tous").click();
    await expect(lignes(page)).toHaveCount(15);
  });

  await etape("« Nécessite action » : le message apparaît dans le filtre correspondant, même après rechargement", async () => {
    await ouvrirMessage(page, "Réunion déplacée à 15h en salle B");
    // Master : un seul bouton « Nécessite une action », dont l'état est porté par aria-pressed (plus de libellé « Retirer … »).
    const bouton = lecture(page).getByRole("button", { name: "Nécessite une action", exact: true });
    await expect(bouton).toHaveAttribute("aria-pressed", "false");
    await bouton.click();
    await expect(bouton).toHaveAttribute("aria-pressed", "true");
    await expect(ligne(page, "Réunion déplacée à 15h en salle B").getByText("À traiter")).toBeVisible();
    await ouvrirBoite(page);
    await filtreStatut(page, /Nécessite action/).click();
    await expect(ligne(page, "Réunion déplacée à 15h en salle B")).toBeVisible();
    await filtreStatut(page, "Tous").click();
  });

  await etape("archiver : le message quitte la boîte, confirmation affichée, persistant après rechargement", async () => {
    await ouvrirMessage(page, "Votre colis a été expédié");
    await lecture(page).getByRole("button", { name: "Archiver" }).click();
    await attendreToast(page, "Message archivé");
    await expect(ligne(page, "Votre colis a été expédié")).toHaveCount(0);
    await expect(lecture(page).getByText("Sélectionne un message pour le lire.")).toBeVisible();
    await ouvrirBoite(page);
    await expect(lignes(page)).toHaveCount(14);
    await expect(ligne(page, "Votre colis a été expédié")).toHaveCount(0);
  });

  await etape("répondre : message vide puis destinataire invalide refusés avec un message clair", async () => {
    await ouvrirMessage(page, "Tu es dispo samedi ?");
    await lecture(page).getByRole("button", { name: "Répondre", exact: true }).click();
    const form = page.getByRole("form", { name: "Répondre" });
    await expect(form.getByLabel("À", { exact: true })).toHaveValue("ibrahima.sow@outlook.com");
    await expect(form.getByLabel("Objet")).toHaveValue("Re: Tu es dispo samedi ?");
    await form.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect(form.getByRole("alert")).toHaveText("Le message est vide : écris ta réponse au-dessus de la signature.");
    // Master rattache l'erreur au champ en cause (aria-invalid + focus).
    await expect(form.getByLabel("Ton message")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Ton message")).toBeFocused();
    await form.getByLabel("Ton message").fill("Oui, je serai là samedi midi.");
    await form.getByLabel("À", { exact: true }).fill("pas-une-adresse");
    await form.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect(form.getByRole("alert")).toHaveText("Adresse de destinataire invalide : « pas-une-adresse ».");
    await expect(form.getByLabel("À", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("À", { exact: true })).toBeFocused();
    // Une adresse valide + un oubli en copie : l'oubli est signalé au lieu d'être ignoré en silence.
    await form.getByLabel("À", { exact: true }).fill("ibrahima.sow@outlook.com");
    await form.getByRole("button", { name: "Ajouter des destinataires en copie (Cc)", exact: true }).click();
    await form.getByLabel("Cc", { exact: true }).fill("kadi");
    await form.getByRole("button", { name: "Envoyer", exact: true }).click();
    await expect(form.getByRole("alert")).toHaveText("Adresse en copie invalide : « kadi ».");
    await expect(form.getByLabel("Cc", { exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Cc", { exact: true })).toBeFocused();
    await expect(form.getByLabel("À", { exact: true })).not.toHaveAttribute("aria-invalid", "true");
    await form.getByLabel("Cc", { exact: true }).fill("");
  });

  await etape("répondre depuis un compte démo : envoi simulé annoncé, message passé « En attente »", async () => {
    const form = page.getByRole("form", { name: "Répondre" });
    await form.getByLabel("À", { exact: true }).fill("ibrahima.sow@outlook.com");
    await form.getByLabel("Marquer « En attente » après l'envoi").check();
    await form.getByRole("button", { name: "Envoyer", exact: true }).click();
    await attendreToast(page, "Réponse simulée (compte de démonstration : rien n'a été envoyé)");
    await expect(form).toBeHidden();
    await expect(ligne(page, "Tu es dispo samedi ?").getByText("En attente")).toBeVisible();
    await ouvrirBoite(page);
    await filtreStatut(page, "En attente").click();
    await expect(ligne(page, "Tu es dispo samedi ?")).toBeVisible();
    await filtreStatut(page, "Tous").click();
  });

  const titreTache = "Envoyer les 3 justificatifs à la compta (e2e)";
  const projet = "Automatisation OpenClaw (démo)";

  await etape("créer une tâche depuis un e-mail : titre obligatoire, puis carte créée dans le projet choisi", async () => {
    await ouvrirMessage(page, "Justificatifs de dépenses - dernier rappel");
    await lecture(page).getByRole("button", { name: "Créer une tâche" }).click();
    const dialogue = page.getByRole("dialog", { name: "Créer une tâche depuis ce message" });
    await expect(dialogue.getByLabel("Titre de la tâche")).toHaveValue("Justificatifs de dépenses - dernier rappel");
    await dialogue.getByLabel("Titre de la tâche").fill("   ");
    await dialogue.getByRole("button", { name: "Créer la tâche" }).click();
    await expect(dialogue.getByRole("alert")).toHaveText("Donne un titre à la tâche.");
    await expect(dialogue.getByLabel("Titre de la tâche")).toHaveAttribute("aria-invalid", "true");
    await expect(dialogue.getByLabel("Titre de la tâche")).toBeFocused();

    await dialogue.getByLabel("Projet").selectOption({ label: projet });
    await dialogue.getByLabel("Titre de la tâche").fill(titreTache);
    await dialogue.getByLabel("Priorité").selectOption({ label: "Élevée" });
    await dialogue.getByRole("button", { name: "Créer la tâche" }).click();
    const toast = await attendreToast(page, `Tâche ajoutée à « ${projet} »`);
    await expect(dialogue).toBeHidden();
    await toast.getByRole("button", { name: "Ouvrir le Kanban" }).click();
  });

  await etape("la carte est dans le Kanban du projet, y compris après rechargement", async () => {
    await expect(page).toHaveURL(/\/projects\/[^/]+$/);
    await expect(page.getByRole("heading", { name: projet, level: 1 })).toBeVisible();
    // Master ajoute à chaque carte un libellé masqué « Déplacer la tâche « … » vers une autre colonne » : on vise la carte
    // elle-même par son nom accessible.
    const carte = page.getByRole("button", { name: `Modifier la tâche : ${titreTache}`, exact: true });
    await expect(carte).toBeVisible();
    await page.reload();
    await expect(carte).toBeVisible();
  });
});
