import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import type { Page } from "@playwright/test";
import { EXCEPTIONS_HTTP, creerSite, etape, expect, test, uniq } from "./support";

// Rédaction : export (Word, HTML, PDF d'originalité), WordPress non relié, fiche du site, optimisation d'une page.
// L'environnement de test n'a aucune clé IA / WordPress : rien ne sort sur Internet (l'optimisation est refusée avant toute lecture).

/** Crée un document par l'interface (Rédaction > Nouveau document) et attend l'éditeur. Renvoie son adresse. */
async function creerDocument(page: Page, siteId: string, motCle: string, titre?: string): Promise<string> {
  await page.goto(`/seo/${siteId}/redaction`);
  await page.getByRole("button", { name: "Nouveau document" }).first().click();
  const dialogue = page.getByRole("dialog", { name: "Nouveau document" });
  await dialogue.getByLabel("Mot-clé cible").fill(motCle);
  if (titre) await dialogue.getByLabel("Titre (facultatif)").fill(titre);
  await dialogue.getByRole("button", { name: "Créer le document" }).click();
  await expect(page).toHaveURL(new RegExp(`/seo/${siteId}/redaction/[^/]+$`));
  await expect(page.getByRole("textbox", { name: "Texte de l'article" })).toBeVisible();
  return page.url();
}

async function lireFichier(chemin: string | null): Promise<Buffer> {
  expect(chemin, "le téléchargement doit produire un fichier").not.toBeNull();
  return readFile(chemin as string);
}

test("export Word / HTML / PDF et WordPress non relié depuis l'éditeur", async ({ page, request }) => {
  const site = await etape("un site de départ est créé", () => creerSite(request));
  const marque = uniq("cacao");
  const titre = `Guide pratique du ${marque}`;
  const phrase = `Le ${marque} se récolte deux fois par an en Côte d'Ivoire.`;

  await etape("je crée un document par l'interface avec un mot-clé cible", async () => {
    await creerDocument(page, site.id, `cacao ${marque}`);
    await expect(page.getByLabel("Titre du document")).toBeVisible();
  });

  await etape("je saisis un titre et un vrai texte dans l'éditeur", async () => {
    await page.getByLabel("Titre du document").fill(titre);
    const editeur = page.getByRole("textbox", { name: "Texte de l'article" });
    await editeur.click();
    await page.keyboard.type(phrase);
    await expect(editeur).toContainText(phrase);
  });

  await etape("tant que le texte n'est pas enregistré, l'export est bloqué et le message l'explique", async () => {
    await expect(page.getByText("L'export reprend la dernière version enregistrée : enregistrez d'abord vos modifications.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Exporter en Word (.docx)" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Exporter en HTML" })).toBeDisabled();
    await expect(page.getByText("Modifications non enregistrées").first()).toBeVisible();
  });

  await etape("j'enregistre : le message disparaît et l'export devient disponible", async () => {
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByText(/Enregistré à \d{2}:\d{2}/)).toBeVisible();
    await expect(page.getByText("L'export reprend la dernière version enregistrée")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Exporter en Word (.docx)" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Exporter en HTML" })).toBeEnabled();
  });

  await etape("l'export HTML télécharge un vrai fichier contenant le titre et le texte", async () => {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter en HTML" }).click()]);
    expect(dl.suggestedFilename()).toBe(`guide-pratique-du-${marque}.html`);
    const html = (await lireFichier(await dl.path())).toString("utf8");
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain(titre);
    expect(html).toContain("Côte d'Ivoire");
    expect(html).toContain(`Le ${marque} se récolte deux fois par an`);
    await expect(page.getByRole("alert").filter({ hasText: /échoué|export/i })).toHaveCount(0);
  });

  await etape("l'export Word télécharge un .docx valide qui contient le texte", async () => {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Exporter en Word (.docx)" }).click()]);
    expect(dl.suggestedFilename()).toBe(`guide-pratique-du-${marque}.docx`);
    const octets = await lireFichier(await dl.path());
    expect(octets.length).toBeGreaterThan(1000);
    expect(octets.subarray(0, 2).toString("latin1")).toBe("PK");
    const zip = await JSZip.loadAsync(octets);
    expect(Object.keys(zip.files)).toContain("word/document.xml");
    const xml = await zip.file("word/document.xml")!.async("string");
    expect(xml).toContain(marque);
    expect(xml).toContain("se récolte deux fois par an");
  });

  await etape("le rapport PDF d'originalité est indisponible sans analyse, avec une raison visible", async () => {
    const pdf = page.getByRole("button", { name: "Rapport d'originalité (PDF)" });
    await expect(pdf).toBeVisible();
    await expect(page.getByText("Disponible après une analyse d'originalité du texte.")).toBeVisible();
    await expect(pdf).toHaveAttribute("aria-disabled", "true");
    // Le clic ne déclenche aucun téléchargement ni erreur.
    let telecharge = false;
    page.once("download", () => (telecharge = true));
    // force : le bouton est volontairement `aria-disabled` (Playwright le juge « non actif ») ; on vérifie que le clic reste sans effet.
    await pdf.click({ force: true });
    await expect(page.getByRole("alert").filter({ hasText: /PDF|relevé/i })).toHaveCount(0);
    expect(telecharge).toBe(false);
  });

  await etape("côté serveur, le PDF sans relevé répond 404 clair (pas de 500)", async () => {
    const m = /redaction\/([^/?#]+)$/.exec(page.url());
    const res = await request.get(`/api/seo/${site.id}/redaction/documents/${m![1]}/originalite/rapport-pdf`);
    expect(res.status()).toBe(404);
  });

  await etape("WordPress n'est pas relié : le message et le lien « Relier WordPress » s'affichent", async () => {
    await expect(page.getByText("WordPress n'est pas relié à ce site.")).toBeVisible();
    const lien = page.getByRole("link", { name: "Relier WordPress" });
    await expect(lien).toHaveAttribute("href", `/seo/${site.id}/parametres#wordpress`);
    await lien.click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/parametres#wordpress$`));
    await expect(page.getByRole("heading", { name: "WordPress", level: 2 }).first()).toBeVisible();
    await expect(page.locator("#wordpress")).toBeVisible();
  });
});

test("fiche du site : saisie complète, validation, liste de mots à éviter et persistance", async ({ page, request }) => {
  const site = await etape("un site de départ est créé", () => creerSite(request));
  await creerDocument(page, site.id, `fiche ${uniq("mc")}`);
  const retour = page.getByRole("link", { name: "Tous les documents" });

  await etape("depuis la liste des documents, le lien « complétez la fiche du site » ouvre la fiche", async () => {
    await retour.click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/redaction$`));
    await page.getByRole("link", { name: "complétez la fiche du site" }).click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/redaction/fiche-site$`));
    // h1 « Rédaction » (layout), « Fiche du site » : titre de l'onglet (h2).
    await expect(page.getByRole("heading", { name: "Rédaction", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Fiche du site", level: 2, exact: true })).toBeVisible();
    await expect(page.getByLabel("Activité")).toBeVisible();
  });

  await etape("fiche vide : « Enregistrer » est inactif tant que rien n'est modifié", async () => {
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  const activite = `Boutique de chocolat artisanal ${uniq("act")}`;
  const public_ = "Gourmands d'Abidjan, cadeaux d'entreprise";
  const consignes = "Vouvoyer le lecteur.\nTerminer chaque article par une question.";

  await etape("validation : un texte trop long affiche le compteur en trop et un message clair, sans enregistrer", async () => {
    await page.getByLabel("Activité").fill("x".repeat(501));
    await expect(page.getByText("501 / 500")).toBeVisible();
    await expect(page.getByText("1 caractère en trop")).toBeAttached();
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "L'activité ne peut pas dépasser 500 caractères." })).toBeVisible();
    await expect(page.getByLabel("Activité")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(/Fiche enregistrée à/)).toHaveCount(0);
  });

  await etape("validation : consignes trop longues", async () => {
    await page.getByLabel("Consignes particulières").fill("y".repeat(2001));
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Les consignes ne peuvent pas dépasser 2000 caractères." })).toBeVisible();
    await page.getByLabel("Consignes particulières").fill("");
  });

  await etape("je corrige puis saisis tous les champs de la fiche", async () => {
    await page.getByLabel("Activité").fill(activite);
    await expect(page.getByRole("alert").filter({ hasText: "L'activité ne peut pas dépasser" })).toHaveCount(0);
    await page.getByLabel("Public visé").fill(public_);
    await page.getByRole("radio", { name: /4\. Soutenu/ }).check();
    await page.getByLabel("Consignes particulières").fill(consignes);
  });

  await etape("liste de mots à éviter : ajout (Entrée, virgule), doublon ignoré, mot trop long refusé, retrait", async () => {
    const champ = page.getByLabel("Mots à éviter", { exact: true });
    await champ.fill("pas cher");
    await champ.press("Enter");
    await champ.fill("gratuit,");
    await champ.press("Enter");
    const liste = page.getByRole("list", { name: "Mots à éviter déjà saisis" });
    await expect(liste.getByRole("listitem")).toHaveCount(2);
    await expect(page.getByText("2 / 50").first()).toBeVisible();
    // Doublon (casse différente) : ignoré sans bruit.
    await champ.fill("PAS CHER");
    await champ.press("Enter");
    await expect(liste.getByRole("listitem")).toHaveCount(2);
    // Mot trop long : refusé avec un message.
    await champ.fill("z".repeat(61));
    await champ.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Un mot à éviter ne peut pas dépasser 60 caractères." })).toBeVisible();
    await expect(liste.getByRole("listitem")).toHaveCount(2);
    // Un troisième mot, puis retrait de « gratuit ».
    await champ.fill("bon marché");
    await champ.press("Enter");
    await expect(liste.getByRole("listitem")).toHaveCount(3);
    await page.getByRole("button", { name: "Retirer « gratuit »" }).click();
    await expect(liste.getByRole("listitem")).toHaveCount(2);
    await expect(liste).not.toContainText("gratuit");
    // Un mot encore en cours de saisie est pris en compte à l'enregistrement.
    await champ.fill("à saisir");
  });

  await etape("j'enregistre : confirmation visible, retour à l'état propre", async () => {
    await expect(page.getByText("Modifications non enregistrées")).toBeVisible();
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText(/Fiche enregistrée à \d{2}:\d{2}/)).toBeVisible();
    await expect(page.getByText("Modifications non enregistrées")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  await etape("après rechargement, chaque champ est conservé", async () => {
    await page.reload();
    await expect(page.getByLabel("Activité")).toHaveValue(activite);
    await expect(page.getByLabel("Public visé")).toHaveValue(public_);
    await expect(page.getByRole("radio", { name: /4\. Soutenu/ })).toBeChecked();
    await expect(page.getByLabel("Consignes particulières")).toHaveValue(consignes);
    const liste = page.getByRole("list", { name: "Mots à éviter déjà saisis" });
    await expect(liste.getByRole("listitem")).toHaveText(["pas cher", "bon marché", "à saisir"]);
    await expect(page.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  await etape("la fiche enregistrée est bien côté serveur (API) et propre à ce site", async () => {
    const res = await request.get(`/api/seo/${site.id}/redaction/fiche-site`);
    expect(res.status()).toBe(200);
    const { profile: fiche, exists } = (await res.json()) as { profile: { activity: string; tone: number; avoidWords: string[] }; exists: boolean };
    expect(exists).toBe(true);
    expect(fiche.activity).toBe(activite);
    expect(fiche.tone).toBe(4);
    expect(fiche.avoidWords).toEqual(["pas cher", "bon marché", "à saisir"]);
    const autre = await creerSite(request);
    const vide = (await (await request.get(`/api/seo/${autre.id}/redaction/fiche-site`)).json()) as { profile: { activity: string }; exists: boolean };
    expect(vide.exists).toBe(false);
    expect(vide.profile.activity).toBe("");
  });

  await etape("je vide un champ et retire un mot : la modification est aussi persistée", async () => {
    await page.getByLabel("Public visé").fill("");
    await page.getByRole("button", { name: "Retirer « pas cher »" }).click();
    await page.getByRole("button", { name: "Enregistrer" }).click();
    await expect(page.getByText(/Fiche enregistrée à/)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Public visé")).toHaveValue("");
    await expect(page.getByRole("list", { name: "Mots à éviter déjà saisis" }).getByRole("listitem")).toHaveText(["bon marché", "à saisir"]);
  });
});

// Exception documentée du garde-fou, limitée à ce seul test : sans clé IA (cas voulu de l'environnement e2e), le serveur répond
// 503 « service non configuré » sur cette route : c'est le contrat prévu (l'écran l'affiche en « IA non configurée »), pas une panne.
// Un 500 sur la même route resterait détecté.
const non503Optimiser = (url: string, status: number) => status === 503 && /\/redaction\/optimiser$/.test(new URL(url).pathname);
test.describe("optimisation", () => {
  test.beforeAll(() => void EXCEPTIONS_HTTP.push(non503Optimiser));
  test.afterAll(() => {
    const i = EXCEPTIONS_HTTP.indexOf(non503Optimiser);
    if (i >= 0) EXCEPTIONS_HTTP.splice(i, 1);
  });
  test("optimiser une page : validation, hors domaine et IA non configurée sans lecture réseau", async ({ page, request }) => {
    const site = await etape("un site de départ est créé", () => creerSite(request));

    await etape("depuis la rédaction, l'onglet « Optimiser une page » s'ouvre", async () => {
      await page.goto(`/seo/${site.id}/redaction`);
      await page.getByRole("navigation", { name: "Sous-onglets de la rédaction" }).getByRole("link", { name: "Optimiser une page" }).click();
      await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/redaction/optimiser$`));
      await expect(page.getByRole("heading", { name: "Rédaction", level: 1, exact: true })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Optimiser une page", level: 2, exact: true })).toBeVisible();
      await expect(page.getByText(`La page doit appartenir à votre site (${site.domain}).`)).toBeVisible();
    });

    await etape("adresse vide : message clair, aucune analyse", async () => {
      await page.getByRole("button", { name: "Analyser la page" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Indiquez l'adresse de la page à optimiser." })).toBeVisible();
      await expect(page.getByLabel("Adresse de la page")).toHaveAttribute("aria-invalid", "true");
    });

    await etape("adresse sans http(s) : message clair", async () => {
      await page.getByLabel("Adresse de la page").fill("ftp://exemple.test/page");
      await page.getByRole("button", { name: "Analyser la page" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "L'adresse doit commencer par http:// ou https://." })).toBeVisible();
    });

    await etape("mot-clé trop long : message clair", async () => {
      await page.getByLabel("Adresse de la page").fill(`https://${site.domain}/page`);
      await page.getByLabel("Mot-clé visé (facultatif)").fill("m".repeat(201));
      await page.getByRole("button", { name: "Analyser la page" }).click();
      await expect(page.getByRole("alert").filter({ hasText: /Le mot-clé ne peut pas dépasser \d+ caractères\./ })).toBeVisible();
      await page.getByLabel("Mot-clé visé (facultatif)").fill("");
    });

    await etape("une adresse d'un autre domaine : avertissement puis refus du serveur, sans lecture de la page", async () => {
      await page.getByLabel("Adresse de la page").fill("https://autre-domaine-fictif.example.org/page");
      await expect(page.getByText(/semble appartenir à autre-domaine-fictif\.example\.org/)).toBeVisible();
      await page.getByRole("button", { name: "Analyser la page" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Cette adresse n'appartient pas au domaine du site." })).toBeVisible();
      await expect(page.getByRole("button", { name: "Analyser la page" })).not.toHaveAttribute("aria-disabled", "true");
    });

    await etape("une page du site sans IA configurée : message « IA non configurée » et lien vers les Paramètres", async () => {
      await page.getByLabel("Adresse de la page").fill(`https://${site.domain}/page`);
      await page.getByLabel("Mot-clé visé (facultatif)").fill("chocolat artisanal");
      await page.getByRole("button", { name: "Analyser la page" }).click();
      const alerte = page.getByRole("alert").filter({ hasText: "IA non configurée" });
      await expect(alerte).toBeVisible();
      await expect(alerte.getByText(/L'IA n'est pas configurée : ajoutez la clé/)).toBeVisible();
      await expect(page.getByText("Lecture de la page et analyse en cours…")).toHaveCount(0);
      await alerte.getByRole("link", { name: "Ouvrir les Paramètres" }).click();
      await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/parametres#ia$`));
    });

    await etape("aucun document n'a été créé par l'analyse refusée", async () => {
      await page.goto(`/seo/${site.id}/redaction`);
      await expect(page.getByText("Aucun document.").or(page.getByText(/Aucun document/)).first()).toBeVisible();
    });
  });
});
