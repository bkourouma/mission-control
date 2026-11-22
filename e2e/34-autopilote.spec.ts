import { creerSite, etape, attendreToast, expect, test } from "./support";

// Autopilote SEO : réglages globaux, journal, état des lieux d'un site. L'environnement de test n'a ni GitHub ni
// MC_SEO_AUTONOMY_ENABLED : l'autopilote est éteint, ce qui doit être expliqué clairement. Aucune fusion n'est déclenchée.
test("autopilote : réglages enregistrés et persistants, journal vide, état des lieux du site", async ({ page, request }) => {
  const site = await etape("création du site de départ par l'API", () => creerSite(request));
  let nouvelleValeur = "";

  await etape("Réglages : l'écran charge et explique que l'autopilote est éteint sur ce serveur", async () => {
    await page.goto("/seo/autopilote/reglages");
    await expect(page.getByRole("heading", { name: "Réglages de l'autopilote", level: 1 })).toBeVisible();
    const bandeau = page.getByRole("status", { name: "État général de l'autopilote" });
    await expect(bandeau.getByRole("heading", { name: /L'autopilote est (éteint|coupé)/ })).toBeVisible();
    await expect(bandeau.getByRole("link", { name: "Voir le journal des actions" })).toBeVisible();
    // Les fusions ne peuvent pas partir : l'état des fusions est explicite et aucune action de mise en ligne n'est cliquée ici.
    await expect(page.getByRole("status", { name: "État des fusions automatiques" })).toBeVisible();
  });

  await etape("Réglages : une valeur invalide est refusée avec un message clair, sans rien enregistrer", async () => {
    const champ = page.getByLabel("Approbations par jour et par site");
    await champ.fill("abc");
    await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /\S/ }).first()).toBeVisible();
    await expect(page.locator("[data-sonner-toast]").filter({ hasText: "Réglages de l'autopilote enregistrés" })).toHaveCount(0);
  });

  await etape("Réglages : modifier un plafond, annuler les modifications, puis modifier et enregistrer", async () => {
    const champ = page.getByLabel("Approbations par jour et par site");
    await page.getByRole("button", { name: "Annuler les modifications" }).click();
    await expect(page.getByText("Aucune modification en attente.")).toBeVisible();
    const actuelle = Number(await champ.inputValue());
    nouvelleValeur = String(actuelle === 3 ? 4 : 3);
    await champ.fill(nouvelleValeur);
    await expect(page.getByText("Vous avez des modifications non enregistrées.")).toBeVisible();
    await page.getByRole("button", { name: "Enregistrer les réglages" }).click();
    await attendreToast(page, "Réglages de l'autopilote enregistrés");
    await expect(page.getByText("Aucune modification en attente.")).toBeVisible();
  });

  await etape("Réglages : la valeur persiste après rechargement", async () => {
    await page.reload();
    await expect(page.getByLabel("Approbations par jour et par site")).toHaveValue(nouvelleValeur);
  });

  await etape("Réglages : le site créé figure dans « Vos sites »", async () => {
    await expect(page.getByRole("heading", { name: "Vos sites" })).toBeVisible();
    const ligne = page.getByRole("row").filter({ hasText: site.domain });
    await expect(ligne).toBeVisible();
    await expect(ligne.getByRole("link", { name: /Régler ce site/ })).toHaveAttribute("href", new RegExp(`/seo/${site.id}/parametres`));
  });

  await etape("Journal : la modification des réglages y est tracée, et les filtres sont accessibles", async () => {
    await page.goto("/seo/autopilote");
    await expect(page.getByRole("heading", { name: "Journal des actions", level: 1 })).toBeVisible();
    await expect(page.getByRole("listitem").filter({ hasText: "Politique modifiée" }).first()).toBeVisible();
    await expect(page.getByText(new RegExp(`approbations par jour \\d+ → ${nouvelleValeur}`)).first()).toBeVisible();
    const filtres = page.getByRole("search", { name: "Filtres du journal des actions" });
    for (const nom of ["Site", "Type d'action", "Gravité", "Période"]) await expect(filtres.getByLabel(nom)).toBeVisible();
  });

  await etape("Journal : filtrer sur le site neuf (aucune action) donne un état vide clair, réinitialisable", async () => {
    // La base de test est partagée : les specs précédentes y ont créé d'autres sites. On choisit donc le site créé par
    // ce test, par son libellé (son nom, unique), jamais par sa position dans la liste.
    await page.getByLabel("Site", { exact: true }).selectOption({ label: site.name });
    await expect(page.getByLabel("Site", { exact: true })).toHaveValue(site.id);
    await expect(page.getByText("Aucune action enregistrée pour ces filtres")).toBeVisible();
    await expect(page.getByText("Élargissez la période ou retirez un filtre")).toBeVisible();
    // Barre de filtres : « Réinitialiser les filtres » ; état vide : « Afficher toutes les actions » (noms distincts).
    await expect(page.getByRole("button", { name: "Réinitialiser les filtres" })).toBeVisible();
    await page.getByRole("button", { name: "Afficher toutes les actions" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "Politique modifiée" }).first()).toBeVisible();
  });

  await etape("État des lieux du site : état vide et raison claire (autopilote désactivé sur ce serveur)", async () => {
    await page.goto(`/seo/${site.id}/autopilote`);
    await expect(page.getByRole("heading", { name: "État des lieux", level: 1 })).toBeVisible();
    await expect(page.getByText(site.domain).first()).toBeVisible();
    await expect(page.getByText("Aucun état des lieux pour ce site")).toBeVisible();
    await expect(page.getByText("L'autopilote est désactivé sur ce serveur")).toBeVisible();
    await expect(page.getByRole("link", { name: "Journal des actions" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Superviseur du site" })).toBeVisible();
  });
});
