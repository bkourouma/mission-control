import { createServer } from "node:net";
import type { Page } from "@playwright/test";
import { attendreToast, etape, expect, test, uniq } from "./support";
import { seedClaudeSession, seedDemo } from "./support/seed";

// Parcours e2e : comptes mail (/accounts), alertes WhatsApp globales (/alerts) et sessions Claude (/sessions).
// Aucun réseau : comptes démo (DemoProvider), passerelle WhatsApp et Google non configurés, INGEST_TOKEN vide.
// Le seul test de connexion IMAP vise 127.0.0.1 sur un port qu'on vient de libérer (donc fermé) : refus immédiat, local.

const carte = (page: Page, nom: string) => page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: nom, level: 3, exact: true }) });

async function ouvrirComptes(page: Page) {
  await page.goto("/accounts");
  await expect(page.getByRole("heading", { name: "Comptes email", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
}

/** Un port TCP local libre au moment de l'appel : on l'ouvre puis on le referme, il refuse donc les connexions. */
async function portFerme(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

test.describe.configure({ mode: "serial" });

test("comptes mail : liste démo, pause/reprise, validation du formulaire, échec de connexion expliqué, suppression", async ({ page }) => {
  await etape("amorçage : 3 comptes démo", async () => seedDemo());

  await etape("/accounts liste les 3 comptes démo avec leur état", async () => {
    await ouvrirComptes(page);
    for (const [nom, email] of [
      ["Gmail Pro", "pro@demo.invalid"],
      ["Gmail Perso", "perso@demo.invalid"],
      ["IMAP Entreprise", "moi@entreprise-demo.invalid"],
    ]) {
      const c = carte(page, nom);
      await expect(c).toBeVisible();
      await expect(c.getByText(email)).toBeVisible();
      await expect(c.getByText("Démo", { exact: true })).toBeVisible();
      await expect(c.getByText("Connecté", { exact: true })).toBeVisible();
    }
  });

  await etape("désactiver la synchronisation d'un compte : « En pause », persistant après rechargement", async () => {
    const c = carte(page, "Gmail Perso");
    await c.getByRole("switch", { name: "Synchronisation active" }).click();
    // Délai large : premier PATCH /api/accounts/[id], compilé à la demande par next dev (24,4 s mesurées sous charge).
    await expect(c.getByRole("switch", { name: "Synchronisation désactivée" })).not.toBeChecked({ timeout: 60_000 });
    await attendreToast(page, "Synchronisation de « Gmail Perso » désactivée.");
    await expect(c.getByText("En pause", { exact: true })).toBeVisible();
    await expect(c.getByRole("button", { name: "Synchroniser Gmail Perso" })).toBeDisabled();
    await ouvrirComptes(page);
    await expect(carte(page, "Gmail Perso").getByText("En pause", { exact: true })).toBeVisible();
    await expect(carte(page, "Gmail Perso").getByRole("switch", { name: "Synchronisation désactivée" })).not.toBeChecked();
  });

  await etape("réactiver : « Connecté » à nouveau, persistant après rechargement", async () => {
    const c = carte(page, "Gmail Perso");
    await c.getByRole("switch", { name: "Synchronisation désactivée" }).click();
    await expect(c.getByRole("switch", { name: "Synchronisation active" })).toBeChecked();
    await attendreToast(page, "Synchronisation de « Gmail Perso » activée.");
    await expect(c.getByText("Connecté", { exact: true })).toBeVisible();
    await ouvrirComptes(page);
    await expect(carte(page, "Gmail Perso").getByText("Connecté", { exact: true })).toBeVisible();
  });

  await etape("synchroniser un compte démo : aucune connexion, l'écran confirme", async () => {
    await carte(page, "Gmail Pro").getByRole("button", { name: "Synchroniser Gmail Pro" }).click();
    await attendreToast(page, "Tout est à jour");
  });

  await etape("Gmail sans identifiants Google : retour sur /accounts avec un message clair", async () => {
    await page.getByRole("button", { name: "Ajouter un compte" }).click();
    const d = page.getByRole("dialog", { name: "Ajouter un compte email" });
    await expect(d.getByRole("tab", { name: "Gmail (OAuth)" })).toHaveAttribute("aria-selected", "true");
    await d.getByLabel("Nom du compte").fill("Gmail e2e");
    // GOOGLE_CLIENT_ID vide en e2e : la route renvoie sur /accounts?error=… sans jamais contacter Google.
    await d.getByRole("link", { name: "Se connecter avec Google" }).click();
    await attendreToast(page, "GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET manquants dans .env");
    await expect(page).toHaveURL(/\/accounts$/);
  });

  await etape("formulaire IMAP : chaque champ manquant ou invalide donne un message clair", async () => {
    await page.getByRole("button", { name: "Ajouter un compte" }).click();
    const d = page.getByRole("dialog", { name: "Ajouter un compte email" });
    await d.getByRole("tab", { name: "IMAP / SMTP" }).click();
    const ajouter = d.getByRole("button", { name: "Ajouter le compte" });
    const alerte = d.getByRole("alert");

    await ajouter.click();
    await expect(alerte).toHaveText("Donne un nom au compte");
    await d.getByLabel("Nom du compte").fill("IMAP e2e");
    await ajouter.click();
    await expect(alerte).toHaveText("Adresse email invalide");
    await d.getByLabel("Adresse email").fill("pas-un-mail");
    await ajouter.click();
    await expect(alerte).toHaveText("Adresse email invalide");
    await d.getByLabel("Adresse email").fill("e2e@exemple.invalid");
    await ajouter.click();
    await expect(alerte).toHaveText("Mot de passe requis");
    await d.getByLabel("Mot de passe").fill("mot-de-passe-factice");
    await ajouter.click();
    await expect(alerte).toHaveText("Indique le serveur (ex. imap.exemple.com).");
    await d.getByLabel("Serveur").fill("serveur invalide !");
    await ajouter.click();
    await expect(alerte).toHaveText("Nom d'hôte invalide (ex. imap.exemple.com)");
    await d.getByLabel("Serveur").fill("127.0.0.1");
    await d.getByRole("textbox", { name: "Port" }).fill("abc");
    await ajouter.click();
    await expect(alerte).toHaveText("Port invalide : un nombre entre 1 et 65535.");
    await d.getByRole("textbox", { name: "Port" }).fill("70000");
    await ajouter.click();
    await expect(alerte).toHaveText("Port invalide : un nombre entre 1 et 65535.");
  });

  await etape("serveur injoignable (127.0.0.1, port fermé) : test et ajout refusés avec une explication, aucun compte créé", async () => {
    const d = page.getByRole("dialog", { name: "Ajouter un compte email" });
    await d.getByRole("textbox", { name: "Port" }).fill(String(await portFerme()));
    await d.getByRole("switch", { name: "SSL/TLS direct (port 993)" }).click(); // connexion en clair : refus immédiat, sans négociation TLS
    await d.getByRole("button", { name: "Tester la connexion" }).click();
    await expect(d.getByRole("alert")).toHaveText("Connexion refusée : vérifie le port et l'option SSL/TLS.");
    await d.getByRole("button", { name: "Ajouter le compte" }).click();
    await expect(d.getByRole("alert")).toHaveText("Connexion refusée : vérifie le port et l'option SSL/TLS.");
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
    await ouvrirComptes(page);
    await expect(page.getByRole("heading", { name: "IMAP e2e" })).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 3 })).toHaveCount(3);
  });

  await etape("supprimer un compte démo : annulation possible, puis suppression confirmée et persistante", async () => {
    await carte(page, "IMAP Entreprise").getByRole("button", { name: "Supprimer IMAP Entreprise" }).click();
    const d = page.getByRole("dialog", { name: "Supprimer « IMAP Entreprise » ?" });
    await expect(d.getByText("Tes messages restent intacts chez ton fournisseur.")).toBeVisible();
    await d.getByRole("button", { name: "Annuler" }).click();
    await expect(d).toBeHidden();
    await expect(carte(page, "IMAP Entreprise")).toBeVisible();

    await carte(page, "IMAP Entreprise").getByRole("button", { name: "Supprimer IMAP Entreprise" }).click();
    // Master : le bouton de confirmation dit « Supprimer définitivement » et le texte annonce l'irréversibilité.
    await expect(d.getByText("Cette action est irréversible.")).toBeVisible();
    await d.getByRole("button", { name: "Supprimer définitivement", exact: true }).click();
    await attendreToast(page, "Compte « IMAP Entreprise » supprimé.");
    await expect(carte(page, "IMAP Entreprise")).toHaveCount(0);
    await ouvrirComptes(page);
    await expect(carte(page, "IMAP Entreprise")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 3 })).toHaveCount(2);
  });

  await etape("ses e-mails ont quitté la boîte globale (10 restants)", async () => {
    await page.goto("/inbox");
    await expect(page.getByRole("region", { name: "Liste des emails" }).locator("[data-email-id]")).toHaveCount(10);
    await expect(page.getByRole("group", { name: "Filtrer par compte" }).getByRole("button", { name: /IMAP Entreprise/ })).toHaveCount(0);
  });
});

test("alertes WhatsApp : passerelle non configurée expliquée, réglages persistants, messages démo visibles", async ({ page, request }) => {
  await etape("amorçage : messages WhatsApp démo", async () => seedDemo());

  await etape("/alerts : passerelle « non configurée » avec ce qui manque, test et activation impossibles", async () => {
    await page.goto("/alerts");
    await expect(page.getByRole("heading", { name: "Alertes WhatsApp", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByText("Non configurée. Il manque dans .env :")).toBeVisible();
    await expect(page.getByText("WHATSAPP_PROVIDER (evolution, twilio, webhook ou openclaw)")).toBeVisible();
    const boutonTest = page.getByRole("button", { name: "Envoyer un test" });
    await expect(boutonTest).toBeDisabled();
    await expect(boutonTest).toHaveAccessibleDescription("Configure la passerelle et le numéro d'abord");
    await expect(page.getByRole("switch", { name: "Alertes désactivées" })).toBeDisabled();
    await expect(page.getByText("Configure la passerelle et le numéro pour pouvoir activer les alertes.")).toBeVisible();
    // Master : état vide « EmptyState », sans point final.
    await expect(page.getByText("Aucune alerte envoyée pour l'instant", { exact: true })).toBeVisible();
  });

  await etape("l'API de test refuse proprement (400 expliqué, aucun envoi)", async () => {
    const res = await request.post("/api/alerts/test");
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toContain("Passerelle non configurée");
  });

  await etape("numéro invalide refusé avec un message clair", async () => {
    await page.getByLabel("Numéro qui reçoit les alertes").fill("abc");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Numéro invalide : utilise le format international, ex. +224620000000.");
  });

  await etape("numéro valide enregistré (confirmation), normalisé et persistant après rechargement", async () => {
    await page.getByLabel("Numéro qui reçoit les alertes").fill("+225 01 51 01 36 99");
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await attendreToast(page, "Numéro enregistré : +2250151013699");
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
    await page.reload();
    await expect(page.getByLabel("Numéro qui reçoit les alertes")).toHaveValue("+2250151013699");
    // Toujours pas de passerelle : le test reste impossible même avec un numéro.
    await expect(page.getByRole("button", { name: "Envoyer un test" })).toBeDisabled();
  });

  await etape("règles : couper « Une tâche passe en Bloqué », régler la priorité e-mail, heures calmes ; persistant", async () => {
    const bloque = page.getByRole("switch", { name: "Une tâche passe en « Bloqué »" });
    await expect(bloque).toBeChecked();
    await bloque.click();
    await expect(bloque).not.toBeChecked();

    await page.getByLabel("À partir de la priorité").selectOption({ label: "Élevée et urgent (plus de messages)" });
    const calmes = page.getByRole("switch", { name: "Heures calmes" });
    if (!(await calmes.isChecked())) await calmes.click();
    await expect(page.getByLabel("De", { exact: true })).toBeVisible();
    await page.getByLabel("De", { exact: true }).fill("21:30");
    await expect(page.getByLabel("De", { exact: true })).toHaveValue("21:30");

    await page.reload();
    await expect(page.getByRole("switch", { name: "Une tâche passe en « Bloqué »" })).not.toBeChecked();
    await expect(page.getByLabel("À partir de la priorité")).toHaveValue("HIGH");
    await expect(page.getByRole("switch", { name: "Heures calmes" })).toBeChecked();
    await expect(page.getByLabel("De", { exact: true })).toHaveValue("21:30");
  });

  await etape("les messages WhatsApp démo sont listés sur l'accueil", async () => {
    await page.goto("/");
    await expect(page.getByText("Alertes & échanges WhatsApp")).toBeVisible();
    await expect(page.getByText("Bonjour, avez-vous reçu ma liste de tissus ?")).toBeVisible();
    await expect(page.getByText("Fatoumata Camara").first()).toBeVisible();
    await expect(page.getByRole("paragraph").filter({ hasText: "Sauvegarde terminée : 212 Mo." })).toBeVisible();
  });
});

test("sessions Claude : ingestion refusée sans jeton, état vide, liste et détail d'une session", async ({ page, request }) => {
  await etape("l'API d'ingestion refuse proprement sans INGEST_TOKEN côté serveur (503 expliqué)", async () => {
    const res = await request.post("/api/ingest/sessions", {
      headers: { Authorization: "Bearer n-importe-quoi" },
      data: { host: "PC", sessions: [{ sessionId: "abcdefgh", live: true }] },
    });
    // 503 voulu : le service n'est pas configuré (jeton absent), ce n'est pas une panne. Appel hors page : pas de garde-fou.
    expect(res.status()).toBe(503);
    expect((await res.json()).error).toBe("INGEST_TOKEN n'est pas configuré côté serveur.");
  });

  await etape("/sessions sans aucune session : état vide compréhensible", async () => {
    await page.goto("/sessions");
    await expect(page.getByRole("heading", { name: "Sessions Claude", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByText("L'agent du PC n'a encore rien rapporté")).toBeVisible();
    await expect(page.getByRole("region", { name: "Sur ce PC" }).getByText("Aucune session récente.")).toBeVisible();
  });

  await etape("une session inconnue affiche « Session introuvable » et un lien de retour", async () => {
    await page.goto("/sessions/session-inexistante");
    await expect(page.getByRole("heading", { name: "Session introuvable", level: 1 })).toBeVisible();
    await expect(page.getByText("Le lien est peut-être erroné, ou la session n'est plus suivie.")).toBeVisible();
    await page.getByRole("link", { name: "← Retour aux sessions" }).click();
    await expect(page).toHaveURL(/\/sessions$/);
  });

  const titre = `Session e2e ${uniq("s")}`;
  await etape("une session rapportée par l'agent (enregistrée comme le ferait l'ingestion)", async () =>
    seedClaudeSession({ sessionId: uniq("sess").replace(/[^A-Za-z0-9_-]/g, "-"), title: titre, prompt: "Corrige le bug du formulaire", reply: "C'est corrigé, les tests passent." }),
  );

  await etape("la session apparaît dans « Sur ce PC », agent actif", async () => {
    await page.goto("/sessions");
    await expect(page.getByText(/Agent du PC actif/)).toBeVisible();
    await expect(page.getByRole("region", { name: "Sur ce PC" }).getByRole("link", { name: new RegExp(titre) })).toBeVisible();
  });

  await etape("le détail montre la demande, l'outil utilisé et la réponse", async () => {
    await page.getByRole("region", { name: "Sur ce PC" }).getByRole("link", { name: new RegExp(titre) }).click();
    await expect(page).toHaveURL(/\/sessions\/[^/]+$/);
    await expect(page.getByRole("heading", { name: titre, level: 1 })).toBeVisible();
    await expect(page.getByText("Corrige le bug du formulaire")).toBeVisible();
    await expect(page.getByText("C'est corrigé, les tests passent.")).toBeVisible();
    await expect(page.getByText("src/exemple.ts").first()).toBeVisible();
  });
});
