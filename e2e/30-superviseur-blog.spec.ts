import { type Page } from "@playwright/test";
import { creerSite, etape, expect, test, uniq } from "./support";
import { preparerSiteBlog } from "./support/blog";

/**
 * Superviseur SEO : ajout d'articles de blog par mot-clé, depuis /seo/superviseur, pilotage par l'interface uniquement.
 *
 * Environnement de test : FAUX GITHUB LOCAL (e2e/support/fake-github.cjs, GITHUB_API_URL du serveur de test). Il sert le dépôt
 * `bkourouma/immotopia_website_v2` (quelques articles dans src/lib/blog.ts) et répond 404 pour tout autre dépôt.
 * Le plan éditorial d'un blog exige un dépôt relié, un fait métier validé et un inventaire complet du site : voir
 * `preparerSiteBlog` (e2e/support/blog.ts). Le worker et le relais ne tournent pas : un run Claude reste « En attente ».
 */

// Le domaine `immotopia.cloud` a un profil de blog (src/lib/seo/superviseur/blog/site-profiles.ts) : il est créé une seule fois
// pour toute la spec (jouée en série) puis réutilisé par tous les tests.
test.describe.configure({ mode: "serial" });

let site: { id: string; name: string; domain: string };
let siteSansDepot: { id: string; name: string; domain: string };
/** Mot-clé unique par test (lettres et chiffres séparés par des espaces : le slug en est déduit). */
const motCleUnique = (prefixe: string) => uniq(prefixe).replace(/-/g, " ");

const PAGE = "/seo/superviseur";
const REPO_IMMO = "bkourouma/immotopia_website_v2";
const REPO_ECOLE = "bkourouma/ecoledigitale_web";

async function ouvrirDialogBlog(page: Page, cible: { name: string } = site) {
  await page.getByRole("button", { name: "+ Ajouter un blog (mot-clé)" }).click();
  const dialog = page.getByRole("dialog", { name: "Ajouter un article de blog par mot-clé" });
  await expect(dialog).toBeVisible();
  // La liste des sites avec blog est chargée (le premier par ordre alphabétique est coché d'office) : on ne garde que le site visé.
  const caseCible = dialog.getByRole("checkbox", { name: new RegExp(cible.name) });
  await expect(caseCible).toBeVisible();
  await caseCible.check();
  for (const autre of [site, siteSansDepot]) {
    if (autre && autre.name !== cible.name) await dialog.getByRole("checkbox", { name: new RegExp(autre.name) }).uncheck();
  }
  return dialog;
}

/** Crée un blog par mot-clé depuis la fenêtre, sans (ou avec) approbation, et attend la confirmation de la page. */
async function creerBlog(page: Page, mot: string, opts: { approuver?: boolean; cible?: { name: string } } = {}) {
  const dialog = await ouvrirDialogBlog(page, opts.cible);
  if (opts.approuver) await dialog.getByRole("checkbox", { name: /Approuver et lancer la rédaction par Claude Code/ }).check();
  await dialog.getByLabel("Mots-clés cibles").fill(mot);
  await dialog.getByRole("button", { name: "Créer la tâche de blog" }).click();
  return dialog;
}

/** Titre de la recommandation créée pour un mot-clé. */
const titreRec = (mot: string) => `Blog : Guide pratique : Comment optimiser votre ${mot}`;
/** Carte de la liste d'une recommandation (par le titre de son bouton). */
const carte = (page: Page, mot: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name: titreRec(mot), exact: true }) });
/** Ouvre le détail de la recommandation, déplie le journal et renvoie l'identifiant du run Claude créé. */
async function runIdDuJournal(page: Page, mot: string, attendu: RegExp = /Dépôt : bkourouma\/immotopia_website_v2/): Promise<string> {
  await carte(page, mot).getByRole("button", { name: titreRec(mot), exact: true }).click();
  const detail = page.getByRole("dialog", { name: titreRec(mot) });
  await expect(detail).toContainText("Journal des exécutions");
  await detail.getByText("Voir le journal").click();
  const journal = detail.locator("pre");
  await expect(journal).toContainText(attendu);
  await expect(journal).toContainText("Run Claude créé : ");
  const m = (await journal.textContent())?.match(/Run Claude créé : (\S+)/);
  if (!m) throw new Error("identifiant du run absent du journal");
  await page.keyboard.press("Escape");
  return m[1];
}
async function toutAfficher(page: Page) {
  await page.getByRole("button", { name: "Tout afficher" }).click();
}

test("le superviseur s'affiche vide et signale que le passage automatique est désactivé", async ({ page, request }) => {
  site = await etape("création du site de départ (domaine à profil de blog) par l'API", () =>
    creerSite(request, { name: uniq("Immo e2e"), domain: "immotopia.cloud" }),
  );
  await etape("dépôt relié (servi par le faux GitHub), fait métier validé et inventaire du site", () => preparerSiteBlog(request, site, REPO_IMMO));
  siteSansDepot = await etape("2e site à profil de blog dont le dépôt est introuvable chez le faux GitHub", async () => {
    const s2 = await creerSite(request, { name: uniq("Ecole e2e"), domain: "ecoledigitale.ci" });
    await preparerSiteBlog(request, s2, REPO_ECOLE);
    return s2;
  });

  await etape("ouverture de la page Superviseur SEO", async () => {
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { name: "Superviseur SEO", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "+ Ajouter un blog (mot-clé)" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tout relancer" })).toBeEnabled();
  });

  await etape("la page explique clairement que le passage horaire est désactivé (MC_SEO_SUPERVISOR_ENABLED=false)", async () => {
    await expect(page.getByText(/passage automatique toutes les heures est désactivé/)).toBeVisible();
    await expect(page.getByText("Le superviseur passe aussi tout seul toutes les heures.")).toHaveCount(0);
  });

  await etape("aucune recommandation, aucun passage : messages d'accueil clairs", async () => {
    await expect(page.getByText(/Aucune recommandation approuvée n'attend/)).toBeVisible();
    await expect(page.getByText(/Aucun passage n'a encore eu lieu/)).toBeVisible();
  });
});

test("validation du formulaire d'ajout de blog : site, mots-clés, plafond de 10", async ({ page }) => {
  await page.goto(PAGE);
  const dialog = await etape("ouverture de la fenêtre « Ajouter un article de blog par mot-clé »", () => ouvrirDialogBlog(page));
  const creer = dialog.getByRole("button", { name: "Créer la tâche de blog" });
  const champ = dialog.getByLabel("Mots-clés cibles");
  const siteCase = dialog.getByRole("checkbox", { name: new RegExp(site.name) });

  await etape("sans mot-clé : bouton grisé et raison expliquée", async () => {
    await expect(creer).toBeDisabled();
    await expect(dialog.getByText("Saisissez au moins un mot-clé pour pouvoir créer la tâche.")).toBeVisible();
    await expect(dialog.getByText("0 / 10 max")).toBeVisible();
  });

  await etape("un mot-clé saisi : le bouton s'active, le compteur suit et le mot-clé est retenu", async () => {
    await champ.fill("gestion locative abidjan");
    await expect(creer).toBeEnabled();
    await expect(dialog.getByText("1 / 10 max")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Retirer le mot-clé gestion locative abidjan" })).toBeVisible();
  });

  await etape("aucun site coché : bouton grisé et raison expliquée", async () => {
    await siteCase.uncheck();
    await expect(creer).toBeDisabled();
    await expect(dialog.getByText("Cochez au moins un site cible pour pouvoir créer la tâche.")).toBeVisible();
    await siteCase.check();
    await expect(creer).toBeEnabled();
  });

  await etape("11 mots-clés : message d'alerte, bouton grisé", async () => {
    await champ.fill(Array.from({ length: 11 }, (_, i) => `mot cle ${i + 1}`).join("\n"));
    await expect(dialog.getByRole("alert").filter({ hasText: "Vous pouvez créer au plus 10 articles de blog par envoi" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Créer 11 tâches de blog" })).toBeDisabled();
  });

  await etape("retour à 10 mots-clés (virgules) : plus d'alerte, bouton actif, libellé au pluriel", async () => {
    await champ.fill(Array.from({ length: 10 }, (_, i) => `mot cle ${i + 1}`).join(", "));
    await expect(dialog.getByText("10 / 10 max")).toBeVisible();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Créer 10 tâches de blog" })).toBeEnabled();
  });

  await etape("« Annuler » ferme la fenêtre sans rien créer", async () => {
    await dialog.getByRole("button", { name: "Annuler" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Aucune recommandation/).first()).toBeVisible();
  });
});

test("création sans approbation : la recommandation apparaît « À examiner », persiste, et son détail montre le plan et la FAQ", async ({ page }) => {
  const mot = motCleUnique("blog-detail");
  await page.goto(PAGE);

  await etape(`création de « ${mot} » sans approbation`, async () => {
    const dialog = await creerBlog(page, mot);
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: `Tâche de blog ajoutée à examiner pour « ${mot} » (${site.name}).` })).toBeVisible();
  });

  await etape("la carte apparaît dans « À décider » : bon site, bon statut, bon mot-clé, bonne page", async () => {
    const c = carte(page, mot);
    await expect(c).toBeVisible();
    await expect(c).toContainText(site.name);
    await expect(c).toContainText("À examiner");
    await expect(c).toContainText(`Page : ${site.domain}/blog/guide-`);
    await expect(c.getByRole("button", { name: /^Appliquer/ })).toBeVisible();
  });

  await etape("après rechargement, la recommandation est toujours là (persistée en base)", async () => {
    await page.reload();
    await expect(carte(page, mot)).toBeVisible();
    await expect(carte(page, mot)).toContainText("À examiner");
  });

  await etape("le détail montre le plan éditorial, la FAQ et la cible", async () => {
    await carte(page, mot).getByRole("button", { name: titreRec(mot), exact: true }).click();
    const detail = page.getByRole("dialog", { name: titreRec(mot) });
    await expect(detail).toBeVisible();
    await expect(detail).toContainText(`Mot-clé cible : ${mot}`);
    await expect(detail).toContainText("Fichier cible : src/lib/blog.ts");
    await expect(detail).toContainText("Structure et plan du contenu");
    await expect(detail).toContainText("La méthode en 4 étapes clés");
    await expect(detail).toContainText("FAQ suggérée");
    await expect(detail).toContainText("Combien de temps faut-il pour optimiser sa démarche ?");
    await expect(detail).toContainText("Quelle est la première étape recommandée ?");
    await expect(detail).toContainText("Sujet du profil du site, inventaire complet et aucune page correspondante");
    await expect(detail.getByRole("link", { name: new RegExp(`^https://${site.domain}/blog/guide-`) })).toBeVisible();
    await expect(detail).toContainText("Aucune exécution pour l'instant.");
    await page.keyboard.press("Escape");
    await expect(detail).toBeHidden();
  });

  await etape("le mot-clé est désormais suivi : il est proposé à la réouverture de la fenêtre", async () => {
    const d = await ouvrirDialogBlog(page);
    await expect(d.getByRole("button", { name: mot.toLowerCase() })).toBeVisible();
    await d.getByRole("button", { name: "Annuler" }).click();
  });
});

test("cycle de vie : Rejeter (motif), Rouvrir, puis Appliquer confie la rédaction à Claude (run « En attente »)", async ({ page }) => {
  const mot = motCleUnique("blog-cycle");
  await page.goto(PAGE);
  await etape(`création de « ${mot} »`, async () => {
    await creerBlog(page, mot);
    await expect(carte(page, mot)).toBeVisible();
  });

  await etape("Rejeter avec un motif : la recommandation quitte « À décider »", async () => {
    await carte(page, mot).getByRole("button", { name: /^Rejeter/ }).click();
    const confirm = page.getByRole("dialog", { name: "Rejeter cette recommandation ?" });
    await expect(confirm).toBeVisible();
    await confirm.getByLabel("Motif (facultatif)").fill("Sujet déjà couvert par un autre article");
    await confirm.getByRole("button", { name: "Rejeter", exact: true }).click();
    await expect(confirm).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: "recommandation rejetée." })).toBeVisible();
    await expect(carte(page, mot)).toHaveCount(0);
  });

  await etape("elle est « Rejetée » avec son motif, même après rechargement", async () => {
    await page.reload();
    await expect(carte(page, mot)).toHaveCount(0);
    await page.getByRole("button", { name: /^Rejeté, résolu ou en échec/ }).click();
    const c = carte(page, mot);
    await expect(c).toBeVisible();
    await expect(c).toContainText("Rejetée");
    await expect(c).toContainText("Motif : Sujet déjà couvert par un autre article");
    await expect(c.getByRole("button", { name: /^Appliquer/ })).toHaveCount(0);
  });

  await etape("Rouvrir : elle repasse « À examiner »", async () => {
    await carte(page, mot).getByRole("button", { name: /^Rouvrir/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "recommandation rouverte, elle repasse « À examiner »." })).toBeVisible();
    await page.getByRole("button", { name: /^À décider/ }).click();
    await page.reload();
    await expect(carte(page, mot)).toContainText("À examiner");
  });

  await etape("Appliquer : la fenêtre de confirmation explique, « Annuler » ne change rien", async () => {
    await carte(page, mot).getByRole("button", { name: /^Appliquer/ }).click();
    const confirm = page.getByRole("dialog", { name: "Appliquer cette modification du site ?" });
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("Claude prépare la modification dans le dépôt du site");
    await confirm.getByRole("button", { name: "Annuler" }).click();
    await expect(confirm).toBeHidden();
    await expect(carte(page, mot)).toContainText("À examiner");
  });

  await etape("Appliquer et confirmer : la recommandation passe « En cours » et un run Claude est créé", async () => {
    await carte(page, mot).getByRole("button", { name: /^Appliquer/ }).click();
    const confirm = page.getByRole("dialog", { name: "Appliquer cette modification du site ?" });
    await confirm.getByRole("button", { name: "Appliquer", exact: true }).click();
    await expect(confirm).toBeHidden();
    await page.reload();
    await page.getByRole("button", { name: /^En cours/ }).first().click();
    await expect(carte(page, mot)).toContainText("En cours");
  });

  const runId = await etape("le détail montre l'exécution et le run Claude créé", async () => {
    return runIdDuJournal(page, mot);
  });

  await etape("le run est « En attente » (ni worker ni relais en test)", async () => {
    await page.goto(`/runs/${runId}`);
    await expect(page.getByText("En attente", { exact: true })).toBeVisible();
    await expect(page.getByText(/le relais du VPS \(OpenClaw\) n'a pas encore pris cette demande/)).toBeVisible();
  });
});

test("création avec « Approuver et lancer » : run en attente visible, panneau d'attente cohérent", async ({ page }) => {
  const mot = motCleUnique("blog-lance");
  await page.goto(PAGE);

  await etape("la case d'approbation explique ce qui se passera", async () => {
    const dialog = await ouvrirDialogBlog(page);
    const approuver = dialog.getByRole("checkbox", { name: /Approuver et lancer la rédaction par Claude Code/ });
    await expect(approuver).not.toBeChecked();
    await expect(dialog.getByText(/sous réserve des plafonds/)).toBeVisible();
    await dialog.getByRole("button", { name: "Annuler" }).click();
  });

  await etape(`création de « ${mot} » avec approbation`, async () => {
    const dialog = await creerBlog(page, mot, { approuver: true });
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("status").filter({ hasText: `Tâche de blog créée et lancée pour « ${mot} » (${site.name}).` })).toBeVisible();
  });

  await etape("après rechargement : la recommandation est « En cours », hors de « À décider »", async () => {
    await page.reload();
    await expect(carte(page, mot)).toHaveCount(0);
    await page.getByRole("button", { name: /^En cours/ }).first().click();
    const c = carte(page, mot);
    await expect(c).toBeVisible();
    await expect(c).toContainText("En cours");
    await expect(c.getByRole("button", { name: /^(Appliquer|Relancer|Réessayer)/ })).toHaveCount(0);
  });

  await etape("le journal montre la demande confiée à Claude et le run est « En attente »", async () => {
    const runId = await runIdDuJournal(page, mot, /Application demandée/);
    await page.goto(`/runs/${runId}`);
    await expect(page.getByText("En attente", { exact: true })).toBeVisible();
  });

  await etape("le panneau d'attente reste cohérent (rien d'approuvé n'attend : le run est déjà créé)", async () => {
    await page.goto(PAGE);
    const attente = page.getByRole("region", { name: "Attente des recommandations approuvées" });
    await expect(attente).toBeVisible();
    await expect(attente).toContainText("Aucune recommandation approuvée n'attend.");
  });
});

test("dépôt du site inaccessible : refus propre (422), aucune tâche de blog créée, le mot-clé saisi est conservé et reste suivi", async ({ page }) => {
  const mot = motCleUnique("blog-refus");
  await page.goto(PAGE);
  const dialog = await creerBlog(page, mot, { cible: siteSansDepot });

  await etape("un message clair explique le refus dans la fenêtre (pas d'erreur serveur)", async () => {
    const alerte = dialog.getByRole("alert");
    await expect(alerte).toContainText(mot);
    await expect(alerte).toContainText(siteSansDepot.name);
    await expect(alerte).toContainText(/dépôt GitHub du site .* n'est pas accessible/);
    await expect(alerte).toContainText("Dépôt introuvable sur GitHub");
    await expect(dialog.getByLabel("Mots-clés cibles")).toHaveValue(mot);
    await expect(dialog.getByRole("button", { name: "Créer la tâche de blog" })).toBeEnabled();
  });

  await etape("après rechargement : aucune tâche (recommandation) de blog n'a été créée pour ce mot-clé", async () => {
    await page.keyboard.press("Escape");
    await page.reload();
    await toutAfficher(page);
    await expect(carte(page, mot)).toHaveCount(0);
  });

  // Comportement existant (src/lib/seo/superviseur/collecteurs/blog.ts) : le mot-clé est enregistré comme suivi pour le site
  // AVANT la lecture du dépôt ; le refus n'annule pas ce suivi. Seule la tâche de blog n'est pas créée.
  await etape("le mot-clé reste suivi pour ce site malgré le refus : il est proposé en suggestion", async () => {
    const d = await ouvrirDialogBlog(page, siteSansDepot);
    await expect(d.getByRole("button", { name: mot.toLowerCase() })).toBeVisible();
    await d.getByRole("button", { name: "Annuler" }).click();
  });
});

test("deux sites cochés, refus sur le second : message clair et tâche du premier visible sans rechargement", async ({ page }) => {
  const mot = motCleUnique("blog-partiel");
  await page.goto(PAGE);

  const dialog = await etape(`création de « ${mot} » sur le site au dépôt accessible puis sur le site au dépôt introuvable`, async () => {
    // Ordre d'envoi = ordre des cases cochées : le site accessible d'abord, le site au dépôt 404 ensuite.
    const d = await ouvrirDialogBlog(page, site);
    await d.getByRole("checkbox", { name: new RegExp(siteSansDepot.name) }).check();
    await expect(d.getByText(/^Sites cibles \(2\//)).toBeVisible();
    await d.getByLabel("Mots-clés cibles").fill(mot);
    await d.getByRole("button", { name: "Créer 2 tâches de blog" }).click();
    return d;
  });

  await etape("le refus est expliqué et annonce la tâche déjà créée avant lui", async () => {
    const alerte = dialog.getByRole("alert");
    await expect(alerte).toContainText(`« ${mot} » (${siteSansDepot.name})`);
    await expect(alerte).toContainText("Dépôt introuvable sur GitHub");
    await expect(alerte).toContainText("1 tâche(s) déjà créée(s) avant ce refus");
  });

  await etape("sans rechargement : la tâche du premier site apparaît dans la liste (et elle seule)", async () => {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    // Délai court, bien inférieur au rafraîchissement automatique de la liste (30 s) : c'est le refus qui relit la liste.
    await expect(carte(page, mot)).toHaveCount(1, { timeout: 5_000 });
    await expect(carte(page, mot)).toContainText(site.name);
    await expect(carte(page, mot)).toContainText("À examiner");
  });

  await etape("après rechargement : toujours une seule tâche, celle du premier site", async () => {
    await page.reload();
    await toutAfficher(page);
    await expect(carte(page, mot)).toHaveCount(1);
    await expect(carte(page, mot)).toContainText(site.name);
  });
});


test("« Tout relancer » : un passage se déroule sans réseau, son résultat est conservé et les blogs existants restent intacts", async ({ page }) => {
  await page.goto(PAGE);
  await toutAfficher(page);
  const titresBlog = page.getByRole("heading", { name: /^Blog : / });
  await expect(titresBlog.first()).toBeVisible();
  const avant = await titresBlog.allTextContents();

  await etape("clic sur « Tout relancer »", async () => {
    await page.getByRole("button", { name: "Tout relancer" }).click();
  });

  await etape("le passage se termine et « Dernier passage » est affiché", async () => {
    const dernier = page.locator("p", { hasText: "Dernier passage :" });
    await expect(dernier).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole("button", { name: "Tout relancer" })).toBeEnabled();
    await expect(page.getByText(/Aucun passage n'a encore eu lieu/)).toHaveCount(0);
  });

  await etape("après rechargement, le dernier passage est toujours là (persisté en base)", async () => {
    await page.reload();
    await expect(page.locator("p", { hasText: "Dernier passage :" })).toBeVisible();
  });

  await etape("la liste reste cohérente : les recommandations de blog existantes sont inchangées (aucun doublon créé)", async () => {
    await toutAfficher(page);
    await expect(titresBlog.first()).toBeVisible();
    expect((await titresBlog.allTextContents()).sort()).toEqual([...avant].sort());
  });
});
