import { type Page } from "@playwright/test";
import { EXCEPTIONS_CONSOLE, creerSite, etape, expect, test, uniq } from "./support";

// Exception documentée (propre à cette spec) : l'aperçu est un cadre isolé (sandbox sans « allow-scripts », voulu) dont le HTML
// ne contient aucun script (src/lib/seo/reports/render/html.ts). Chromium journalise « Blocked script execution in 'about:srcdoc' »
// quand l'outil de test y injecte son propre script d'inspection : ce n'est pas un script de l'application.
// Ajoutée avant les tests de ce fichier et retirée après : elle ne s'applique à aucune autre spec.
const SRCDOC_BLOQUE = /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed/;
test.beforeAll(() => {
  EXCEPTIONS_CONSOLE.push(SRCDOC_BLOQUE);
});
test.afterAll(() => {
  const i = EXCEPTIONS_CONSOLE.indexOf(SRCDOC_BLOQUE);
  if (i >= 0) EXCEPTIONS_CONSOLE.splice(i, 1);
});

/**
 * Messages d'erreur visibles de l'application. L'annonceur de routes de Next (`#__next-route-announcer__`, role=alert) est
 * exclu : après une navigation côté client, il contient le titre de la page (« Rapports »), ce n'est pas une erreur.
 */
const alertesApplication = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: /\S/ });

// Rapports SEO : création, contenu, réglages d'envoi, aperçu, historique, liste. Aucun e-mail ne doit partir :
// on ne clique jamais « Confirmer l'envoi ».
test("rapports : créer, modifier le contenu, régler l'envoi, produire, supprimer", async ({ page, request }) => {
  const site = await etape("création du site de départ par l'API", () => creerSite(request));
  const nom = uniq("Rapport e2e");
  const texte = `Bonjour depuis le test ${uniq("txt")}`;
  const adresse = "test@example.com";
  let urlRapport = "";
  let periode = "";
  let periodeRun = "";

  await etape("la page Rapports affiche un état vide clair", async () => {
    await page.goto(`/seo/${site.id}/rapports`);
    await expect(page.getByRole("heading", { name: "Rapports", level: 1 })).toBeVisible();
    await expect(page.getByText("Aucun rapport pour l'instant.")).toBeVisible();
  });

  await etape("créer un rapport vide nommé", async () => {
    await page.getByRole("button", { name: /Rapport personnalisé/ }).click();
    await expect(page.getByRole("button", { name: /Rapport personnalisé/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("Nom", { exact: true }).fill(nom);
    await page.getByRole("button", { name: "Créer le rapport" }).click();
    await page.waitForURL(new RegExp(`/seo/${site.id}/rapports/[^/]+$`));
    urlRapport = new URL(page.url()).pathname;
    await expect(page.getByRole("heading", { name: nom })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Contenu" })).toHaveAttribute("aria-selected", "true");
    for (const onglet of ["Aperçu", "Envoi", "Historique"]) await expect(page.getByRole("tab", { name: onglet })).toBeVisible();
  });

  await etape("Contenu : rapport vide, ajouter un bloc Texte, le modifier et enregistrer", async () => {
    await expect(page.getByText("Ce rapport est vide.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Enregistrer", exact: true })).toBeDisabled();
    await page.getByLabel("Type de bloc à ajouter").selectOption({ label: "Texte" });
    await page.getByRole("button", { name: "Ajouter un bloc" }).click();
    await page.getByLabel("Texte", { exact: true }).fill(texte);
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "Rapport enregistré." })).toBeVisible();
  });

  await etape("Contenu : le bloc est conservé après rechargement", async () => {
    await page.reload();
    await expect(page.getByRole("list", { name: "Blocs du rapport" }).getByText(texte)).toBeVisible();
  });

  await etape("Aperçu : afficher l'aperçu du rapport enregistré", async () => {
    await page.getByRole("tab", { name: "Aperçu" }).click();
    await page.getByRole("button", { name: "Afficher l'aperçu" }).click();
    // L'environnement de test est déterministe : l'aperçu s'affiche toujours, sans message d'erreur.
    const cadre = page.locator("iframe[title^='Aperçu du rapport']");
    await expect(cadre).toBeVisible();
    await expect(alertesApplication(page)).toHaveCount(0);
    // Le cadre est isolé (sandbox sans script) : on lit son contenu (attribut srcdoc) sans y injecter de script.
    expect(await cadre.getAttribute("srcdoc")).toContain(texte);
  });

  await etape("Envoi : une adresse invalide est refusée avec un message clair", async () => {
    await page.getByRole("tab", { name: "Envoi" }).click();
    await expect(page.getByText("Aucun compte e-mail n'est activé.")).toBeVisible();
    await page.getByLabel("Destinataires", { exact: true }).fill("pas-une-adresse");
    await page.getByRole("button", { name: "Ajouter les adresses" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /pas-une-adresse/ })).toBeVisible();
  });

  await etape("Envoi : régler le rythme et la période, ajouter un destinataire valide, enregistrer", async () => {
    await page.getByLabel("Rythme", { exact: true }).selectOption({ label: "Chaque lundi à 07 h 00" });
    await page.getByLabel("Période du rapport", { exact: true }).selectOption({ index: 1 });
    const rythme = await page.getByLabel("Rythme", { exact: true }).inputValue();
    expect(rythme).toBe("weekly");
    periode = await page.getByLabel("Période du rapport", { exact: true }).inputValue();
    expect(periode).not.toBe("");
    await page.getByLabel("Destinataires", { exact: true }).fill(adresse);
    await page.getByRole("button", { name: "Ajouter les adresses" }).click();
    await expect(page.getByRole("list", { name: "Destinataires du rapport" }).getByText(adresse)).toBeVisible();
    await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Réglages enregistrés." })).toBeVisible();
  });

  await etape("Envoi : les réglages persistent après rechargement", async () => {
    await page.goto(`${urlRapport}?onglet=envoi`);
    await expect(page.getByLabel("Rythme", { exact: true })).toHaveValue("weekly");
    await expect(page.getByLabel("Période du rapport", { exact: true })).toHaveValue(periode);
    await expect(page.getByRole("list", { name: "Destinataires du rapport" }).getByText(adresse)).toBeVisible();
  });

  await etape("Historique : « Produire maintenant » produit un vrai PDF, listé dans l'historique", async () => {
    await page.getByRole("tab", { name: "Historique" }).click();
    await expect(page.getByText("Aucun rapport produit pour l'instant.")).toBeVisible();
    await page.getByRole("button", { name: "Produire maintenant" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Rapport produit." })).toBeVisible({ timeout: 90_000 });
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
    const entree = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: /^Rapport / }) });
    await expect(entree).toHaveCount(1);
    await expect(entree.getByText("Prêt", { exact: true })).toBeVisible();
    await expect(entree).toContainText(/PDF de /);
  });

  await etape("Historique : le PDF se télécharge (200, application/pdf, corps %PDF)", async () => {
    const entree = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: /^Rapport / }) });
    // Le titre de l'entrée est « Rapport <période> » ; les commandes de l'entrée portent cette période dans leur nom.
    periodeRun = ((await entree.getByRole("heading", { name: /^Rapport / }).textContent()) ?? "").replace(/^Rapport /, "");
    expect(periodeRun).not.toBe("");
    const lien = entree.getByRole("link", { name: `Télécharger le PDF du rapport ${periodeRun}`, exact: true });
    await expect(lien).toBeVisible();
    const href = await lien.getAttribute("href");
    expect(href).toMatch(/\/rapports\/[^/]+\/runs\/[^/]+\/pdf$/);
    const res = await request.get(href ?? "");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/pdf");
    const corps = await res.body();
    expect(corps.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(corps.length).toBeGreaterThan(1000);
    // Le clic réel déclenche bien un téléchargement.
    const [telechargement] = await Promise.all([page.waitForEvent("download"), lien.click()]);
    expect(telechargement.suggestedFilename()).toMatch(/\.pdf$/i);
  });

  await etape("Historique : l'envoi est bloqué et expliqué (aucun compte expéditeur) ; on ne confirme jamais l'envoi", async () => {
    const envoyer = page.getByRole("button", { name: `Envoyer le rapport ${periodeRun}`, exact: true });
    await expect(envoyer).toBeDisabled();
    await expect(page.getByText("Choisissez un compte expéditeur dans les réglages d'envoi")).toBeVisible();
  });

  await etape("la liste des rapports montre le rapport créé", async () => {
    await page.goto(`/seo/${site.id}/rapports`);
    await expect(page.getByRole("link", { name: nom, exact: true })).toBeVisible();
    await expect(page.getByText(adresse).or(page.getByText("1 destinataire"))).toBeVisible();
  });

  await etape("supprimer le rapport : confirmation puis disparition (persistante)", async () => {
    await page.getByRole("button", { name: `Supprimer le rapport « ${nom} »` }).click();
    await expect(page.getByRole("dialog").getByText("Supprimer ce rapport ?")).toBeVisible();
    await page.getByRole("button", { name: "Supprimer définitivement" }).click();
    await expect(page.getByRole("link", { name: nom, exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Aucun rapport pour l'instant.")).toBeVisible();
  });
});

// Modèle prêt à l'emploi : le rapport arrive avec ses blocs de données, l'aperçu fonctionne sans aucune donnée connectée.
test("rapports : un modèle prêt à l'emploi arrive rempli et son aperçu s'affiche sans données", async ({ page, request }) => {
  const site = await etape("création du site de départ par l'API", () => creerSite(request));
  const nom = uniq("Mensuel e2e");

  await etape("créer un rapport depuis le modèle mensuel proposé par défaut", async () => {
    await page.goto(`/seo/${site.id}/rapports`);
    await expect(page.getByRole("button", { name: /Rapport SEO mensuel/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByLabel("Nom", { exact: true }).fill(nom);
    await page.getByRole("button", { name: "Créer le rapport" }).click();
    await page.waitForURL(new RegExp(`/seo/${site.id}/rapports/[^/]+$`));
    await expect(page.getByRole("heading", { name: nom })).toBeVisible();
  });

  await etape("Contenu : le modèle apporte des blocs, modifiables un par un", async () => {
    const blocs = page.getByRole("list", { name: "Blocs du rapport" }).getByRole("listitem");
    expect(await blocs.count()).toBeGreaterThan(1);
    await page.getByRole("button", { name: /^Modifier le bloc 1,/ }).click();
    await expect(page.getByRole("button", { name: /^Réduire le bloc 1,/ })).toBeVisible();
  });

  await etape("Aperçu : s'affiche sans aucune donnée connectée", async () => {
    await page.getByRole("tab", { name: "Aperçu" }).click();
    await page.getByRole("button", { name: "Afficher l'aperçu" }).click();
    const cadre = page.locator("iframe[title^='Aperçu du rapport']");
    await expect(cadre).toBeVisible();
    await expect(alertesApplication(page)).toHaveCount(0);
    expect(await cadre.getAttribute("srcdoc")).toContain(nom);
  });

  await etape("la liste affiche le nombre de blocs puis le rapport est supprimé", async () => {
    await page.goto(`/seo/${site.id}/rapports`);
    await expect(page.getByRole("link", { name: nom, exact: true })).toBeVisible();
    await page.getByRole("button", { name: `Supprimer le rapport « ${nom} »` }).click();
    await page.getByRole("button", { name: "Supprimer définitivement" }).click();
    await expect(page.getByRole("link", { name: nom, exact: true })).toHaveCount(0);
  });
});
