import type { Locator, Page, Request, Route } from "@playwright/test";
import { EXCEPTIONS_HTTP, creerSite, etape, expect, test, uniq } from "./support";

/**
 * Rédaction : panneau « Brief » et actions IA (construire le brief, générer l'article, commande sur sélection).
 * L'environnement de test n'a ni clé IA ni identifiants DataForSEO : les actions payantes doivent répondre par un
 * message clair (service non configuré), sans perdre le travail de l'utilisateur. Tout est piloté par l'interface.
 */

/**
 * Exception documentée du garde-fou HTTP >= 500, limitée à ce fichier : sans clé IA ni identifiants DataForSEO, les routes
 * `brief`, `generer` et `commande` répondent 503 « service non configuré », réponse VOULUE (l'interface la traduit en notice
 * « IA non configurée »). Seul le statut 503 sur ces trois routes est toléré ; tout autre >= 500 (dont un 500) fait échouer.
 */
const NON_CONFIGURE_503 = (url: string, status: number) => status === 503 && /\/redaction\/documents\/[^/]+\/(brief|generer|commande)$/.test(new URL(url).pathname);
test.beforeAll(() => {
  EXCEPTIONS_HTTP.push(NON_CONFIGURE_503);
});
test.afterAll(() => {
  const i = EXCEPTIONS_HTTP.indexOf(NON_CONFIGURE_503);
  if (i >= 0) EXCEPTIONS_HTTP.splice(i, 1);
});

const REDACTION = (siteId: string) => `/seo/${siteId}/redaction`;

/** Crée le document par l'interface (liste des documents -> « Nouveau document ») et renvoie son id. */
async function creerDocument(page: Page, siteId: string, motCle: string): Promise<string> {
  await page.goto(REDACTION(siteId));
  await page.getByRole("button", { name: "Nouveau document" }).first().click();
  const dialogue = page.getByRole("dialog");
  await expect(dialogue.getByRole("heading", { name: "Nouveau document" })).toBeVisible();
  await dialogue.getByLabel("Mot-clé cible").fill(motCle);
  await dialogue.getByRole("button", { name: "Créer le document" }).click();
  await page.waitForURL(new RegExp(`/seo/${siteId}/redaction/(?!fiche-site|optimiser)[^/?#]+$`));
  await expect(page.getByLabel("Texte de l'article")).toBeVisible();
  return page.url().split("/").pop() as string;
}

async function ouvrirOngletBrief(page: Page) {
  await page.getByRole("tab", { name: "Brief" }).click();
  await expect(page.getByRole("region", { name: "Brief de contenu" })).toBeVisible();
}

/** Déplie une section du brief (éléments <details>) si elle est repliée. */
async function deplier(brief: Locator, titre: string) {
  const details = brief.locator("details").filter({ has: brief.page().locator("summary", { hasText: titre }) });
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
  await expect(details).toHaveAttribute("open", "");
}

async function enregistrer(page: Page) {
  await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByText(/^Enregistré à /)).toBeVisible();
}

test.describe("rédaction : brief et IA sans service configuré", () => {
  test("brief manuel, validation, persistance et construction impossible sans service", async ({ page, request }) => {
    const site = await etape("Un site de test est créé (service)", () => creerSite(request));
    const motCle = uniq("brief manuel");
    const docId = await etape("Depuis la liste des documents, je crée un document par « Nouveau document » + mot-clé cible", () =>
      creerDocument(page, site.id, motCle),
    );
    expect(docId).toMatch(/\S+/);

    const brief = page.getByRole("region", { name: "Brief de contenu" });

    await etape("J'ouvre l'onglet « Brief » : le brief est vide et ne peut pas être validé, avec une explication", async () => {
      await ouvrirOngletBrief(page);
      await expect(brief.getByText("Le brief est vide.")).toBeVisible();
      const valider = brief.getByRole("button", { name: "Valider le brief" });
      await expect(valider).toBeDisabled();
      await expect(valider).toHaveAccessibleDescription(/ajoutez au moins un intertitre au plan/i);
      await expect(brief.getByText(/Pour valider le brief, ajoutez au moins un intertitre/)).toBeVisible();
      await expect(brief.getByText("Brief validé")).toHaveCount(0);
    });

    await etape("J'ajoute deux termes à employer et j'en retire un", async () => {
      const nouveauTerme = brief.getByLabel("Nouveau terme", { exact: true });
      await nouveauTerme.fill("terme alpha");
      await brief.getByRole("button", { name: "Ajouter ce terme", exact: true }).click();
      await expect(brief.getByText("terme alpha", { exact: true })).toBeVisible();
      await expect(nouveauTerme).toHaveValue("");
      await nouveauTerme.fill("terme bêta");
      await nouveauTerme.press("Enter");
      await expect(brief.getByText("terme bêta", { exact: true })).toBeVisible();
      await brief.getByRole("button", { name: "Retirer le terme « terme bêta »" }).click();
      await expect(brief.getByText("terme bêta", { exact: true })).toHaveCount(0);
      await expect(brief.getByText("terme alpha", { exact: true })).toBeVisible();
    });

    await etape("Un doublon de terme est refusé avec un message clair, sans rien ajouter", async () => {
      const nouveauTerme = brief.getByLabel("Nouveau terme", { exact: true });
      await nouveauTerme.fill("Terme Alpha");
      await brief.getByRole("button", { name: "Ajouter ce terme", exact: true }).click();
      await expect(brief.getByRole("alert").first()).toBeVisible();
      await expect(brief.getByText("terme alpha", { exact: true })).toHaveCount(1);
      await nouveauTerme.fill("");
    });

    await etape("Je saisis deux questions à traiter et je retire la seconde", async () => {
      await deplier(brief, "Questions à traiter");
      const nouvelle = brief.getByLabel("Nouvelle question", { exact: true });
      await nouvelle.fill("Quelle est la première question ?");
      await brief.getByRole("button", { name: "Ajouter cette question", exact: true }).click();
      await nouvelle.fill("Quelle est la seconde question ?");
      await nouvelle.press("Enter");
      await expect(brief.getByText("Quelle est la seconde question ?")).toBeVisible();
      await brief.getByRole("button", { name: "Retirer la question 2" }).click();
      await expect(brief.getByText("Quelle est la seconde question ?")).toHaveCount(0);
      await expect(brief.getByText("Quelle est la première question ?")).toBeVisible();
    });

    await etape("Je règle la longueur visée et je choisis un ton « Soutenu »", async () => {
      await deplier(brief, "Longueur");
      const cible = brief.getByLabel("Longueur visée", { exact: true });
      await cible.fill("1000");
      await expect(cible).toHaveValue("1000");
      // Valeur hors bornes : message clair, la valeur enregistrée du brief ne change pas.
      await cible.fill("50");
      await expect(brief.getByText(/doit être comprise entre/)).toBeVisible();
      await cible.fill("1000");
      await expect(brief.getByText(/doit être comprise entre/)).toHaveCount(0);

      await deplier(brief, "Ton visé");
      await brief.locator("label", { hasText: /^\s*4\s*Soutenu\s*$/ }).click();
      await expect(brief.getByRole("radio", { name: /4\s*Soutenu/ })).toBeChecked();
    });

    await etape("Il manque encore un intertitre : la validation reste bloquée et le message l'explique", async () => {
      await expect(brief.getByRole("button", { name: "Valider le brief" })).toBeDisabled();
      await expect(brief.getByText(/Pour valider le brief, ajoutez au moins un intertitre/)).toBeVisible();
    });

    await etape("J'ajoute deux intertitres au plan, j'en renomme un et je change son niveau", async () => {
      const nouvel = brief.getByLabel("Nouvel intertitre", { exact: true });
      await nouvel.fill("Premier intertitre");
      await brief.getByRole("button", { name: "Ajouter cet intertitre", exact: true }).click();
      await nouvel.fill("Second intertitre");
      await nouvel.press("Enter");
      await expect(brief.getByLabel("Intertitre 2", { exact: true })).toHaveValue("Second intertitre");
      const premier = brief.getByLabel("Intertitre 1", { exact: true });
      await premier.fill("Intertitre renommé");
      await premier.press("Enter");
      await expect(premier).toHaveValue("Intertitre renommé");
      await brief.getByRole("button", { name: "Passer en H3" }).last().click();
      await expect(brief.getByRole("button", { name: "Passer en H2" })).toHaveCount(1);
    });

    await etape("« Valider le brief » affiche le badge « Brief validé » puis je l'enregistre avec « Enregistrer »", async () => {
      await brief.getByRole("button", { name: "Valider le brief" }).click();
      await expect(brief.getByText("Brief validé")).toBeVisible();
      await expect(brief.getByRole("button", { name: "Valider le brief" })).toHaveCount(0);
      await enregistrer(page);
    });

    await etape("Je recharge la page : tout le brief manuel enregistré est toujours là", async () => {
      await page.reload();
      await expect(page.getByLabel("Texte de l'article")).toBeVisible();
      await ouvrirOngletBrief(page);
      await expect(brief.getByText("terme alpha", { exact: true })).toBeVisible();
      await expect(brief.getByText("terme bêta", { exact: true })).toHaveCount(0);
      await expect(brief.getByLabel("Intertitre 1", { exact: true })).toHaveValue("Intertitre renommé");
      await expect(brief.getByLabel("Intertitre 2", { exact: true })).toHaveValue("Second intertitre");
      await deplier(brief, "Questions à traiter");
      await expect(brief.getByText("Quelle est la première question ?")).toBeVisible();
      await expect(brief.getByText("Quelle est la seconde question ?")).toHaveCount(0);
      await deplier(brief, "Longueur");
      await expect(brief.getByLabel("Longueur visée", { exact: true })).toHaveValue("1000");
      await deplier(brief, "Ton visé");
      await expect(brief.getByRole("radio", { name: /4\s*Soutenu/ })).toBeChecked();
    });

    await etape("La validation du brief est conservée : après rechargement, le badge « Brief validé » est toujours là", async () => {
      await expect(brief.getByText("Brief validé")).toBeVisible();
      await expect(brief.getByRole("button", { name: "Valider le brief" })).toHaveCount(0);
    });

    await etape("Modifier le brief après validation retire la validation", async () => {
      await brief.getByLabel("Nouveau terme", { exact: true }).fill("terme gamma");
      await brief.getByRole("button", { name: "Ajouter ce terme", exact: true }).click();
      await expect(brief.getByText("terme gamma", { exact: true })).toBeVisible();
      await expect(brief.getByText("Brief validé")).toHaveCount(0);
      await expect(brief.getByRole("button", { name: "Valider le brief" })).toBeEnabled();
    });

    await etape("Brief modifié puis enregistré : après rechargement, il n'est plus validé", async () => {
      await enregistrer(page);
      await page.reload();
      await expect(page.getByLabel("Texte de l'article")).toBeVisible();
      await ouvrirOngletBrief(page);
      await expect(brief.getByText("terme gamma", { exact: true })).toBeVisible();
      await expect(brief.getByText("Brief validé")).toHaveCount(0);
      await expect(brief.getByRole("button", { name: "Valider le brief" })).toBeEnabled();
    });

    await etape("Je le valide à nouveau sans rien modifier : la validation s'enregistre seule et survit au rechargement", async () => {
      await brief.getByRole("button", { name: "Valider le brief" }).click();
      await expect(brief.getByText("Brief validé")).toBeVisible();
      // Pas de bouton « Enregistrer » à cliquer : la validation part toute seule.
      await expect(page.getByText(/^Enregistré à /)).toBeVisible();
      await page.reload();
      await expect(page.getByLabel("Texte de l'article")).toBeVisible();
      await ouvrirOngletBrief(page);
      await expect(brief.getByText("Brief validé")).toBeVisible();
    });

    await etape("« Construire le brief » sans DataForSEO ni IA : message clair, bouton réutilisable, brief manuel intact", async () => {
      const construire = brief.getByRole("button", { name: "Construire le brief" });
      const reponse = page.waitForResponse((r) => r.url().includes(`/documents/${docId}/brief`) && r.request().method() === "POST");
      await construire.click();
      expect((await reponse).status()).toBe(503);
      const notice = brief.getByRole("alert").filter({ hasText: "IA non configurée" });
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(/OPENROUTER_API_KEY/);
      await expect(construire).toBeEnabled();
      await expect(brief.getByText("terme alpha", { exact: true })).toBeVisible();
      await expect(brief.getByText("terme gamma", { exact: true })).toBeVisible();
      await expect(brief.getByLabel("Intertitre 1", { exact: true })).toHaveValue("Intertitre renommé");
      // Un deuxième essai donne la même réponse claire, sans blocage de l'interface.
      await construire.click();
      await expect(notice).toBeVisible();
      await expect(construire).toBeEnabled();
    });

    await etape("Le lien « Ouvrir les Paramètres » du message mène aux réglages de l'IA", async () => {
      await brief.getByRole("link", { name: "Ouvrir les Paramètres" }).click();
      await page.waitForURL(new RegExp(`/seo/${site.id}/parametres#ia$`));
      await expect(page.locator("#ia")).toBeVisible();
    });

    await etape("Le brief enregistré en base est inchangé après ces échecs : rechargement du document", async () => {
      await page.goto(`${REDACTION(site.id)}/${docId}`);
      await ouvrirOngletBrief(page);
      await expect(brief.getByText("terme alpha", { exact: true })).toBeVisible();
      await expect(brief.getByLabel("Intertitre 2", { exact: true })).toHaveValue("Second intertitre");
    });
  });

  test("générer l'article : validation requise, confirmation, IA non configurée, texte conservé ; commande sur sélection", async ({ page, request }) => {
    const site = await etape("Un site de test est créé (service)", () => creerSite(request));
    const docId = await etape("Je crée un document par l'interface", () => creerDocument(page, site.id, uniq("generation ia")));
    const generation = page.getByRole("region", { name: "Génération de l'article" });
    const commandes = page.getByRole("region", { name: "Commandes IA sur la sélection" });
    const editeur = page.getByLabel("Texte de l'article");
    const brief = page.getByRole("region", { name: "Brief de contenu" });
    const appelsGenerer: string[] = [];
    const appelsCommande: string[] = [];
    const surRequete = (r: Request) => {
      if (r.method() !== "POST") return;
      if (r.url().includes(`/documents/${docId}/generer`)) appelsGenerer.push(r.url());
      if (r.url().includes(`/documents/${docId}/commande`)) appelsCommande.push(r.url());
    };
    page.on("request", surRequete);

    await etape("Brief non validé : « Générer l'article » est inactif et dit « Validez d'abord le brief »", async () => {
      await expect(generation.getByText("Validez d'abord le brief")).toBeVisible();
      const generer = generation.getByRole("button", { name: "Générer l'article" });
      await expect(generer).toHaveAttribute("aria-disabled", "true");
      await generer.click({ force: true });
      await expect(generation.getByRole("alert")).toHaveCount(0);
      expect(appelsGenerer).toEqual([]);
    });

    const texte = "Mon texte précieux écrit à la main avant toute génération.";
    await etape("J'écris un texte dans l'éditeur « Texte de l'article » et je l'enregistre", async () => {
      await editeur.click();
      await page.keyboard.type(texte);
      await expect(editeur).toContainText(texte);
      await enregistrer(page);
    });

    await etape("Je renseigne un intertitre dans le brief et je le valide", async () => {
      await ouvrirOngletBrief(page);
      await brief.getByLabel("Nouvel intertitre", { exact: true }).fill("Introduction");
      await brief.getByRole("button", { name: "Ajouter cet intertitre", exact: true }).click();
      await brief.getByRole("button", { name: "Valider le brief" }).click();
      await expect(brief.getByText("Brief validé")).toBeVisible();
      await expect(generation.getByText("Validez d'abord le brief")).toHaveCount(0);
    });

    await etape("Avec du texte existant, le bouton devient « Régénérer l'article » et demande confirmation", async () => {
      const regenerer = generation.getByRole("button", { name: "Régénérer l'article" });
      await expect(regenerer).not.toHaveAttribute("aria-disabled", "true");
      await regenerer.click();
      const dialogue = generation.getByRole("alertdialog");
      await expect(dialogue).toContainText("Remplacer le texte actuel ?");
      await expect(dialogue).toContainText("Une version de votre texte actuel est conservée dans l'historique.");
      await dialogue.getByRole("button", { name: "Annuler" }).click();
      await expect(generation.getByRole("alertdialog")).toHaveCount(0);
      expect(appelsGenerer).toEqual([]);
      await expect(editeur).toContainText(texte);
    });

    await etape("« Remplacer et générer » sans clé IA : notice « IA non configurée » + lien vers les Paramètres, texte intact", async () => {
      await generation.getByRole("button", { name: "Régénérer l'article" }).click();
      const reponse = page.waitForResponse((r) => r.url().includes(`/documents/${docId}/generer`) && r.request().method() === "POST");
      await generation.getByRole("button", { name: "Remplacer et générer" }).click();
      expect((await reponse).status()).toBe(503);
      const notice = generation.getByRole("alert").filter({ hasText: "IA non configurée" });
      await expect(notice).toBeVisible();
      await expect(editeur).toContainText(texte);
      await expect(editeur).toHaveAttribute("contenteditable", "true");
      await expect(generation.getByRole("button", { name: "Régénérer l'article" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeEnabled();
    });

    await etape("Le texte reste après rechargement de la page", async () => {
      await page.reload();
      await expect(editeur).toContainText(texte);
    });

    await etape("Le lien « Ouvrir les Paramètres » ouvre vraiment les réglages de l'IA", async () => {
      // Après rechargement le brief enregistré a un plan : la génération est de nouveau possible, on relance pour retrouver la notice.
      const regenerer = generation.getByRole("button", { name: "Régénérer l'article" });
      await regenerer.click();
      await generation.getByRole("button", { name: "Remplacer et générer" }).click();
      const lien = generation.getByRole("link", { name: "Ouvrir les Paramètres" });
      await expect(lien).toBeVisible();
      await expect(lien).toHaveAttribute("href", `/seo/${site.id}/parametres#ia`);
      await lien.click();
      await page.waitForURL(new RegExp(`/seo/${site.id}/parametres#ia$`));
      await expect(page.locator("#ia")).toBeVisible();
    });

    await etape("Commande IA sur sélection : sans sélection les commandes sont inactives et le message l'explique", async () => {
      await page.goto(`${REDACTION(site.id)}/${docId}`);
      await expect(editeur).toContainText(texte);
      await expect(commandes.getByText("Sélectionnez un passage du texte pour utiliser l'IA").first()).toBeVisible();
      const lancer = commandes.getByRole("button", { name: "Reformuler la sélection" });
      await expect(lancer).toHaveAttribute("aria-disabled", "true");
      await lancer.click({ force: true });
      await expect(commandes.getByRole("alert")).toHaveCount(0);
      expect(appelsCommande).toEqual([]);
    });

    await etape("Je sélectionne le texte et je lance « Reformuler la sélection » sans clé IA : message clair, texte intact", async () => {
      await editeur.click();
      await page.keyboard.press("Control+A");
      await expect(commandes.getByText(/Passage sélectionné : \d+ caractères/)).toBeVisible();
      const lancer = commandes.getByRole("button", { name: "Reformuler la sélection" });
      await expect(lancer).not.toHaveAttribute("aria-disabled", "true");
      const reponse = page.waitForResponse((r) => r.url().includes(`/documents/${docId}/commande`) && r.request().method() === "POST");
      await lancer.click({ force: true });
      expect((await reponse).status()).toBe(503);
      const notice = commandes.getByRole("alert").filter({ hasText: "IA non configurée" });
      await expect(notice).toBeVisible();
      await expect(notice.getByRole("link", { name: "Ouvrir les Paramètres" })).toHaveAttribute("href", `/seo/${site.id}/parametres#ia`);
      await expect(commandes.getByRole("button", { name: "Remplacer la sélection" })).toHaveCount(0);
      await expect(editeur).toContainText(texte);
    });

    await etape("Après la commande refusée, le texte est intact même après rechargement", async () => {
      await page.reload();
      await expect(editeur).toContainText(texte);
    });
    page.off("request", surRequete);
  });

  test("générer l'article en échec ne fait pas perdre un texte saisi mais pas encore enregistré, sans doublon de version", async ({ page, request }) => {
    const site = await creerSite(request);
    const docId = await creerDocument(page, site.id, uniq("texte non enregistre"));
    const editeur = page.getByLabel("Texte de l'article");
    const generation = page.getByRole("region", { name: "Génération de l'article" });
    const brief = page.getByRole("region", { name: "Brief de contenu" });
    const versionsAvant = () =>
      page
        .getByRole("list", { name: "Versions, de la plus récente à la plus ancienne" })
        .getByRole("button")
        .filter({ hasText: "Avant la génération" });
    // Créations de version (POST /versions) comptées à la source, sans dépendre du rafraîchissement de la liste.
    const creationsVersion: string[] = [];
    const surRequete = (r: Request) => {
      if (r.method() === "POST" && new URL(r.url()).pathname.endsWith(`/documents/${docId}/versions`)) creationsVersion.push(r.url());
    };
    page.on("request", surRequete);

    /** Confirme la régénération et attend la réponse 503 de /generer : l'enregistrement préalable (et sa version) est alors terminé. */
    async function genererEnEchec() {
      await generation.getByRole("button", { name: "Régénérer l'article" }).click();
      const reponse = page.waitForResponse((r) => r.url().includes(`/documents/${docId}/generer`) && r.request().method() === "POST");
      await generation.getByRole("button", { name: "Remplacer et générer" }).click();
      expect((await reponse).status()).toBe(503);
      await expect(generation.getByRole("alert")).toContainText("IA non configurée");
      await expect(generation.getByRole("button", { name: "Régénérer l'article" })).toBeVisible();
    }

    await etape("Je valide d'abord un brief avec un intertitre", async () => {
      await ouvrirOngletBrief(page);
      await brief.getByLabel("Nouvel intertitre", { exact: true }).fill("Introduction");
      await brief.getByRole("button", { name: "Ajouter cet intertitre", exact: true }).click();
      await brief.getByRole("button", { name: "Valider le brief" }).click();
      await expect(brief.getByText("Brief validé")).toBeVisible();
    });
    await etape("J'écris un texte sans l'enregistrer, puis je lance la génération (qui échoue : IA non configurée)", async () => {
      await editeur.click();
      await page.keyboard.type("Texte tapé mais pas encore enregistré.");
      await genererEnEchec();
      expect(creationsVersion).toHaveLength(1);
    });
    await etape("Mon texte est toujours dans l'éditeur", async () => {
      await expect(editeur).toContainText("Texte tapé mais pas encore enregistré.");
    });
    await etape("La promesse de la confirmation est tenue : l'onglet Versions garde une version avec ce texte", async () => {
      await page.getByRole("tab", { name: "Versions" }).click();
      await expect(versionsAvant()).toHaveCount(1);
      await versionsAvant().click();
      await expect(page.getByText("Texte tapé mais pas encore enregistré.").last()).toBeVisible();
    });
    await etape("Je relance la génération sans toucher au texte : nouvel échec, aucune nouvelle version « Avant la génération »", async () => {
      await genererEnEchec();
      expect(creationsVersion).toHaveLength(1);
      await expect(editeur).toContainText("Texte tapé mais pas encore enregistré.");
    });
    await etape("Je modifie le texte puis je relance : une nouvelle version « Avant la génération » est créée", async () => {
      await editeur.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" Ajout.");
      await expect(editeur).toContainText("Texte tapé mais pas encore enregistré. Ajout.");
      await genererEnEchec();
      expect(creationsVersion).toHaveLength(2);
    });
    await etape("Le texte est enregistré (rien ne se perd) ; relu du serveur, l'historique compte deux versions « Avant la génération »", async () => {
      await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
      await expect(page.getByText(/Enregistré à \d{2}:\d{2}/)).toBeVisible();
      await page.reload();
      await expect(editeur).toContainText("Texte tapé mais pas encore enregistré. Ajout.");
      await page.getByRole("tab", { name: "Versions" }).click();
      await expect(versionsAvant()).toHaveCount(2);
    });
    page.off("request", surRequete);
  });

  test("si l'enregistrement du texte échoue, la génération ne démarre pas et une alerte l'explique", async ({ page, request }) => {
    const site = await creerSite(request);
    const docId = await creerDocument(page, site.id, uniq("enregistrement en echec"));
    const editeur = page.getByLabel("Texte de l'article");
    const generation = page.getByRole("region", { name: "Génération de l'article" });
    const brief = page.getByRole("region", { name: "Brief de contenu" });
    const appels: string[] = [];
    const surRequete = (r: Request) => {
      if (r.method() !== "POST") return;
      const chemin = new URL(r.url()).pathname;
      if (chemin.endsWith(`/documents/${docId}/generer`) || chemin.endsWith(`/documents/${docId}/versions`)) appels.push(chemin);
    };
    page.on("request", surRequete);
    // Coupure réseau simulée côté navigateur sur l'enregistrement du document (PATCH) : `abort()` ne produit aucune réponse
    // HTTP (rien pour le garde-fou >= 500) et le message console « Failed to load resource » est déjà toléré par e2e/support.
    const coupure = (url: URL) => url.pathname.endsWith(`/redaction/documents/${docId}`);
    const patchsCoupes: string[] = [];
    const couper = async (route: Route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      patchsCoupes.push(route.request().url());
      await route.abort("internetdisconnected");
    };

    await etape("Je valide un brief avec un intertitre (la connexion fonctionne encore)", async () => {
      await ouvrirOngletBrief(page);
      await brief.getByLabel("Nouvel intertitre", { exact: true }).fill("Introduction");
      await brief.getByRole("button", { name: "Ajouter cet intertitre", exact: true }).click();
      await brief.getByRole("button", { name: "Valider le brief" }).click();
      await expect(brief.getByText("Brief validé")).toBeVisible();
      await expect(page.getByText(/^Enregistré à /)).toBeVisible();
    });
    await etape("J'écris un texte, la connexion est coupée, je confirme « Remplacer et générer » : alerte, aucune génération", async () => {
      await editeur.click();
      await page.keyboard.type("Texte qui ne peut pas être enregistré.");
      await page.route(coupure, couper);
      await generation.getByRole("button", { name: "Régénérer l'article" }).click();
      await generation.getByRole("button", { name: "Remplacer et générer" }).click();
      await expect(generation.getByRole("alert")).toHaveText(/La génération n'a pas démarré : votre texte n'a pas pu être enregistré/);
      expect(patchsCoupes).toHaveLength(1);
      // L'alerte n'apparaît qu'une fois la décision prise (enregistrement refusé) : rien n'est parti vers /generer ni /versions.
      expect(appels).toEqual([]);
      await expect(page.getByText("Échec de l'enregistrement : modifications non enregistrées")).toBeVisible();
      await expect(editeur).toContainText("Texte qui ne peut pas être enregistré.");
      await expect(generation.getByRole("button", { name: "Régénérer l'article" })).toBeVisible();
    });
    await etape("La connexion revient : la relance enregistre le texte puis tente la génération (IA non configurée)", async () => {
      await page.unroute(coupure, couper);
      await generation.getByRole("button", { name: "Régénérer l'article" }).click();
      const reponse = page.waitForResponse((r) => r.url().includes(`/documents/${docId}/generer`) && r.request().method() === "POST");
      await generation.getByRole("button", { name: "Remplacer et générer" }).click();
      expect((await reponse).status()).toBe(503);
      await expect(generation.getByRole("alert").filter({ hasText: "IA non configurée" })).toBeVisible();
      await expect(generation.getByText(/La génération n'a pas démarré/)).toHaveCount(0);
      expect(patchsCoupes).toHaveLength(1);
      await page.reload();
      await expect(editeur).toContainText("Texte qui ne peut pas être enregistré.");
    });
    page.off("request", surRequete);
  });
});
