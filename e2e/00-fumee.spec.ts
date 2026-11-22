import { creerSite, etape, expect, test } from "./support";

// Fumée : l'application démarre sur la base e2e dédiée et les pages SEO de base répondent sans erreur.
test("fumée : accueil, navigation SEO, formulaire de création, site créé listé", async ({ page, request }) => {
  await etape("la page d'accueil se charge", async () => {
    const res = await page.goto("/");
    expect(res?.status()).toBeLessThan(400);
    await expect(page.locator("body")).toBeVisible();
  });

  await etape("la page /seo s'affiche", async () => {
    await page.goto("/seo");
    await expect(page.getByRole("heading", { name: "Projets", level: 1 })).toBeVisible();
  });

  await etape("/seo/nouveau montre le formulaire", async () => {
    await page.goto("/seo/nouveau");
    await expect(page.getByRole("heading", { name: "Nouveau site", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Créer un site à la main" })).toBeVisible();
    await expect(page.locator("form").first()).toBeVisible();
  });

  const site = await etape("création d'un site par l'API", () => creerSite(request));

  await etape("le site apparaît dans la liste des projets", async () => {
    await page.goto("/seo");
    await expect(page.getByText(site.domain).first()).toBeVisible();
  });
});
