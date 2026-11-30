import { startFakeWordPress, type FakeWordPress } from "../src/lib/seo/wordpress/fake-wordpress-server";
import { attendreToast, creerSite, etape, expect, test, uniq } from "./support";

/**
 * Concurrents et paramètres d'un site, pilotés par l'interface comme un utilisateur.
 * Le site de départ est créé par l'API ; ensuite tout passe par l'écran.
 * Aucune requête vers Internet : WordPress est remplacé par un faux serveur local (127.0.0.1, port libre) lancé par la spec.
 */

const SECTIONS = [
  { id: "general", label: "Général", titre: "Général" },
  { id: "sources", label: "Sources de données", titre: "Sources de données" },
  { id: "concurrents", label: "Concurrents", titre: "Concurrents" },
  { id: "releves", label: "Relevés de positions", titre: "Relevés de positions (DataForSEO)" },
  { id: "audit", label: "Audit", titre: "Audit" },
  { id: "autopilote", label: "Autopilote", titre: "Autopilote" },
  { id: "ia", label: "IA", titre: "IA" },
  { id: "wordpress", label: "WordPress", titre: "WordPress" },
  { id: "structure", label: "Structure", titre: "Structure (logo et couleurs)" },
  { id: "dossier", label: "Dossier", titre: "Dossier" },
  { id: "zone-sensible", label: "Zone sensible", titre: "Zone sensible" },
] as const;

test("concurrents : ajout, validations, doublon, retrait, persistance et écran Concurrents", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));
  const d1 = `${uniq("conc")}.example.org`;
  const d2 = `${uniq("conc")}.example.net`;
  const nom1 = "Premier rival";
  const section = page.locator("#concurrents");
  const champDomaine = section.getByLabel("Domaine du concurrent");
  const champNom = section.getByLabel(/^Nom/);
  const ajouter = section.getByRole("button", { name: "Ajouter le concurrent" });
  const liste = section.getByRole("list", { name: "Concurrents du site" });

  await etape("la section Concurrents est vide au départ", async () => {
    await page.goto(`/seo/${site.id}/parametres#concurrents`);
    await expect(page.locator("#concurrents-titre")).toBeVisible();
    await expect(section.getByText("Aucun concurrent pour l'instant.")).toBeVisible();
    await expect(section.getByText("0 / 10", { exact: true })).toBeVisible();
  });

  await etape("champ vide : message clair, rien n'est ajouté", async () => {
    await ajouter.click();
    await expect(section.getByRole("alert")).toHaveText("Saisissez le domaine du concurrent.");
    await expect(champDomaine).toHaveAttribute("aria-invalid", "true");
    await expect(section.getByText("0 / 10", { exact: true })).toBeVisible();
  });

  await etape("domaine invalide : le serveur refuse avec un message compréhensible", async () => {
    await champDomaine.fill("pas un domaine");
    // Premier POST du lancement sur la route des concurrents : sa première compilation a dépassé 20 s sous charge (run 1
    // du 22/11). Délai élargi pour cette seule réponse, dont le statut est vérifié (refus 400, pas d'erreur serveur).
    const reponse = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === `/api/seo/sites/${site.id}/concurrents`, { timeout: 60_000 });
    await ajouter.click();
    expect((await reponse).status()).toBe(400);
    await expect(section.getByRole("alert")).toContainText(/domaine du concurrent est invalide/i);
    await expect(liste).toHaveCount(0);
  });

  await etape("le domaine du site lui-même est refusé", async () => {
    await champDomaine.fill(site.domain);
    await ajouter.click();
    await expect(section.getByRole("alert")).toContainText("celui du site lui-même");
  });

  await etape("ajout d'un premier concurrent avec un nom", async () => {
    await champDomaine.fill(d1);
    await champNom.fill(nom1);
    await ajouter.click();
    await attendreToast(page, `Concurrent ${d1} ajouté`);
    const ligne = liste.getByRole("listitem").filter({ hasText: d1 });
    await expect(ligne).toBeVisible();
    await expect(ligne).toContainText(nom1);
    await expect(section.getByText("1 / 10", { exact: true })).toBeVisible();
    // Les champs sont vidés et l'erreur précédente a disparu.
    await expect(champDomaine).toHaveValue("");
    await expect(champNom).toHaveValue("");
    await expect(section.getByRole("alert")).toHaveCount(0);
  });

  await etape("ajout d'un second concurrent saisi comme une adresse : il est normalisé", async () => {
    await champDomaine.fill(`https://www.${d2.toUpperCase()}/blog?x=1`);
    await ajouter.click();
    await attendreToast(page, `Concurrent ${d2} ajouté`);
    await expect(liste.getByRole("listitem").filter({ hasText: d2 })).toBeVisible();
    await expect(section.getByText("2 / 10", { exact: true })).toBeVisible();
  });

  await etape("doublon : message clair, la liste reste à 2", async () => {
    await champDomaine.fill(d1);
    await ajouter.click();
    await expect(section.getByRole("alert")).toHaveText("Ce concurrent est déjà dans la liste.");
    await expect(liste.getByRole("listitem")).toHaveCount(2);
    await expect(section.getByText("2 / 10", { exact: true })).toBeVisible();
    // Corriger la saisie efface le message.
    await champDomaine.fill("");
    await expect(section.getByRole("alert")).toHaveCount(0);
  });

  await etape("après rechargement, les deux concurrents sont toujours là", async () => {
    await page.reload();
    await expect(liste.getByRole("listitem")).toHaveCount(2);
    await expect(liste.getByRole("listitem").filter({ hasText: d1 })).toContainText(nom1);
    await expect(liste.getByRole("listitem").filter({ hasText: d2 })).toBeVisible();
    await expect(section.getByText("2 / 10", { exact: true })).toBeVisible();
  });

  await etape("retrait du premier concurrent", async () => {
    await section.getByRole("button", { name: `Retirer le concurrent ${d1}` }).click();
    await attendreToast(page, `Concurrent ${d1} retiré`);
    await expect(liste.getByRole("listitem")).toHaveCount(1);
    await expect(liste.getByText(d1)).toHaveCount(0);
    await expect(section.getByText("1 / 10", { exact: true })).toBeVisible();
    await page.reload();
    await expect(liste.getByRole("listitem")).toHaveCount(1);
    await expect(liste.getByText(d2)).toBeVisible();
    await expect(liste.getByText(d1)).toHaveCount(0);
  });

  await etape("l'écran Concurrents s'ouvre sans erreur et explique l'absence de relevés", async () => {
    await page.goto(`/seo/${site.id}/concurrents`);
    await expect(page.getByRole("heading", { name: "Concurrents", level: 1 })).toBeVisible();
    // Aucun mot-clé suivi et aucun service de données configuré : un encart explicite, pas une page vide ni une erreur.
    await expect(page.getByRole("status").filter({ hasText: "Aucun mot-clé suivi pour ce site" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ouvrir Positions → Vue d'ensemble" })).toBeVisible();
  });

  await etape("l'écart de mots-clés propose le concurrent suivi (et pas celui retiré)", async () => {
    const nav = page.getByRole("navigation", { name: "Vues de l'écran Concurrents" });
    await nav.getByRole("link", { name: "Écart de mots-clés" }).click();
    await expect(page).toHaveURL(/vue=ecart/);
    await expect(nav.getByRole("link", { name: "Écart de mots-clés" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("checkbox", { name: `Comparer avec ${d2}` })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: `Comparer avec ${d1}` })).toHaveCount(0);
  });

  await etape("chaque vue de l'écran Concurrents se rend sans erreur", async () => {
    const nav = page.getByRole("navigation", { name: "Vues de l'écran Concurrents" });
    for (const vue of ["Comparaison", "Découverte", "Variations", "Vue d'un domaine", "Écart de mots-clés"]) {
      await nav.getByRole("link", { name: vue, exact: true }).click();
      await expect(nav.getByRole("link", { name: vue, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { name: "Concurrents", level: 1 })).toBeVisible();
    }
  });
});

test("général : nom, ville et pays enregistrés, validations, persistance et visibilité dans l'application", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));
  const nouveauNom = `Renommé ${uniq("site")}`;
  const section = page.locator("#general");
  const champNom = section.getByLabel(/^Nom/);
  const champVille = section.getByLabel(/^Ville cible/);
  const champPays = section.getByLabel("Pays", { exact: true });
  const enregistrer = section.getByRole("button", { name: "Enregistrer" });

  await etape("le formulaire reflète le site et « Enregistrer » est inactif sans modification", async () => {
    await page.goto(`/seo/${site.id}/parametres#general`);
    await expect(champNom).toHaveValue(site.name);
    await expect(section.getByLabel("Domaine ou adresse du site")).toHaveValue(site.domain);
    await expect(champPays).toHaveValue("ci");
    await expect(enregistrer).toBeDisabled();
    await expect(section.getByText("Aucune modification à enregistrer.")).toBeVisible();
  });

  await etape("nom vidé : message de validation clair, rien n'est enregistré", async () => {
    await champNom.fill("");
    await expect(enregistrer).toBeEnabled();
    await enregistrer.click();
    await expect(section.getByRole("alert")).toHaveText("Le nom ne peut pas être vide.");
    await expect(champNom).toHaveAttribute("aria-invalid", "true");
    await page.reload();
    await expect(champNom).toHaveValue(site.name);
  });

  await etape("domaine vidé : message de validation clair", async () => {
    await section.getByLabel("Domaine ou adresse du site").fill("");
    await enregistrer.click();
    await expect(section.getByRole("alert")).toHaveText("Saisissez le domaine ou l'adresse du site.");
    await page.reload();
    await expect(section.getByLabel("Domaine ou adresse du site")).toHaveValue(site.domain);
  });

  await etape("modification du nom, de la ville et du pays puis enregistrement", async () => {
    await champNom.fill(nouveauNom);
    await champVille.fill("Dakar");
    await champPays.selectOption("sn");
    // Premier PATCH du lancement sur /api/seo/sites/[id] (les validations précédentes restent dans le navigateur) : sa
    // première compilation par `next dev` a pris 22 s sous charge (journal du 24/11, run 4), plus que les 15 s du toast.
    // Délai élargi pour cette seule réponse, dont le statut est vérifié ; le toast garde son délai normal.
    const reponse = page.waitForResponse((r) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/seo/sites/${site.id}`, { timeout: 60_000 });
    await enregistrer.click();
    expect((await reponse).status()).toBe(200);
    await attendreToast(page, "Modifications enregistrées");
    await expect(section.getByText("Aucune modification à enregistrer.")).toBeVisible();
    await expect(enregistrer).toBeDisabled();
  });

  await etape("après rechargement, les valeurs sont conservées", async () => {
    await page.reload();
    await expect(champNom).toHaveValue(nouveauNom);
    await expect(champVille).toHaveValue("Dakar");
    await expect(champPays).toHaveValue("sn");
  });

  await etape("le nouveau nom apparaît dans l'en-tête du site", async () => {
    await expect(page.locator("p").filter({ hasText: new RegExp(`^${nouveauNom}$`) }).first()).toBeVisible();
  });

  await etape("le nouveau nom apparaît dans la liste des projets", async () => {
    await page.goto("/seo");
    await expect(page.getByRole("heading", { name: "Projets", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: nouveauNom }).first()).toBeVisible();
    await expect(page.getByRole("link", { name: site.name, exact: true })).toHaveCount(0);
  });
});

test("navigation des sections des paramètres : les 11 ancres mènent à une section qui se rend sans erreur", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));

  await etape("la page des paramètres s'ouvre avec ses 11 sections", async () => {
    await page.goto(`/seo/${site.id}/parametres`);
    await expect(page.getByRole("heading", { name: "Paramètres", level: 1 })).toBeVisible();
    const nav = page.getByRole("navigation", { name: "Sections des paramètres" });
    await expect(nav.getByRole("link")).toHaveCount(SECTIONS.length);
  });

  for (const s of SECTIONS) {
    await etape(`l'ancre « ${s.label} » mène à la section`, async () => {
      const nav = page.getByRole("navigation", { name: "Sections des paramètres" });
      await nav.getByRole("link", { name: s.label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`#${s.id}$`));
      await expect(page.locator(`#${s.id}-titre`)).toHaveText(s.titre);
      await expect(page.locator(`#${s.id}-titre`)).toBeInViewport();
    });
  }

  await etape("aucune section ne reste en chargement ni n'affiche d'erreur", async () => {
    for (const s of SECTIONS) {
      const section = page.locator(`#${s.id}`);
      await section.scrollIntoViewIfNeeded();
      await expect(section, `section « ${s.label} » encore en chargement`).not.toContainText(/Chargement/);
      await expect(section.getByRole("alert"), `section « ${s.label} » : message d'erreur affiché`).toHaveCount(0);
    }
  });

  await etape("rechargement direct sur une ancre : la section est affichée", async () => {
    await page.goto(`/seo/${site.id}/parametres#zone-sensible`);
    await expect(page.locator("#zone-sensible-titre")).toBeInViewport();
  });
});

test("zone sensible : suppression gardée par la confirmation, archivage puis désarchivage", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));
  const zone = page.locator("#zone-sensible");

  await etape("la zone sensible affiche archivage et suppression", async () => {
    await page.goto(`/seo/${site.id}/parametres#zone-sensible`);
    await expect(zone.getByRole("button", { name: "Archiver", exact: true })).toBeVisible();
    await expect(zone.getByRole("button", { name: "Supprimer le site" })).toBeVisible();
  });

  await etape("la suppression exige de retaper le domaine ; on annule sans rien supprimer", async () => {
    await zone.getByRole("button", { name: "Supprimer le site" }).click();
    const dialogue = page.getByRole("dialog");
    await expect(dialogue).toBeVisible();
    const confirmer = dialogue.getByRole("button", { name: "Supprimer définitivement" });
    await expect(confirmer).toBeDisabled();
    await dialogue.getByLabel(/Pour confirmer, saisissez/).fill("autre-domaine.example");
    await expect(confirmer).toBeDisabled();
    await dialogue.getByRole("button", { name: "Annuler" }).click();
    await expect(dialogue).toBeHidden();
    // Le site existe toujours.
    await page.reload();
    await expect(page.locator("#zone-sensible-titre")).toBeVisible();
  });

  await etape("archivage du site", async () => {
    await zone.getByRole("button", { name: "Archiver", exact: true }).click();
    await attendreToast(page, "Site archivé");
    await expect(page.getByRole("status").filter({ hasText: "Ce site est archivé." })).toBeVisible();
    await expect(zone.getByRole("button", { name: "Désarchiver" })).toBeVisible();
  });

  await etape("l'archivage persiste et verrouille les réglages WordPress", async () => {
    await page.reload();
    await expect(page.getByRole("status").filter({ hasText: "Ce site est archivé." })).toBeVisible();
    await expect(page.locator("#wordpress").getByText("Ce site est archivé : les réglages WordPress sont en lecture seule.")).toBeVisible();
    await expect(page.locator("#wordpress").getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  await etape("désarchivage du site", async () => {
    await zone.getByRole("button", { name: "Désarchiver" }).click();
    await attendreToast(page, "Site désarchivé");
    await expect(zone.getByRole("button", { name: "Archiver", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText("Ce site est archivé.")).toHaveCount(0);
    await expect(page.locator("#wordpress").getByRole("button", { name: "Enregistrer" })).toBeEnabled();
  });
});

test("WordPress : validations du formulaire, enregistrement vers un faux serveur local, catégorie et suppression", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));
  const section = page.locator("#wordpress");
  const champUrl = section.getByLabel("Adresse du site WordPress");
  const champUtilisateur = section.getByLabel("Utilisateur WordPress");
  // `exact` : l'infobulle voisine s'appelle « Aide : mot de passe d'application ».
  const champMotDePasse = section.getByLabel("Mot de passe d'application", { exact: true });
  const enregistrer = section.getByRole("button", { name: "Enregistrer" });

  await etape("la section affiche une connexion non configurée", async () => {
    await page.goto(`/seo/${site.id}/parametres#wordpress`);
    await expect(section.getByText("Non configurée")).toBeVisible();
    await expect(champUrl).toBeEnabled();
    await expect(section.getByText("Comment créer un mot de passe d'application ?")).toBeVisible();
  });

  await etape("formulaire vide : trois messages clairs", async () => {
    await enregistrer.click();
    await expect(section.getByText("Indiquez l'adresse du site WordPress.")).toBeVisible();
    await expect(section.getByText("Indiquez l'utilisateur WordPress.")).toBeVisible();
    await expect(section.getByText("Indiquez le mot de passe d'application.")).toBeVisible();
    await expect(champUrl).toHaveAttribute("aria-invalid", "true");
  });

  await etape("adresse sans protocole : message clair", async () => {
    await champUrl.fill("mon-site.example.com");
    await champUtilisateur.fill("editeur");
    await champMotDePasse.fill("abcd efgh ijkl mnop");
    await enregistrer.click();
    await expect(section.getByText("L'adresse doit commencer par https:// (ou http:// pour un test en local).")).toBeVisible();
  });

  await etape("tester sans rien saisir : explication, aucune requête réseau", async () => {
    await champUrl.fill("");
    await champUtilisateur.fill("");
    await champMotDePasse.fill("");
    await section.getByRole("button", { name: "Tester la connexion" }).click();
    await expect(section.getByRole("alert")).toHaveText("Renseignez l'adresse, l'utilisateur et le mot de passe d'application pour tester la connexion.");
  });

  const faux: FakeWordPress = await startFakeWordPress({ categories: [{ id: 5, name: "Actualités", slug: "actualites" }] });
  try {
    await etape("enregistrement vers le faux WordPress local (127.0.0.1)", async () => {
      await champUrl.fill(faux.baseUrl);
      await champUtilisateur.fill("editeur");
      await champMotDePasse.fill("abcd efgh ijkl mnop");
      await enregistrer.click();
      await expect(section.getByRole("status").filter({ hasText: "Connexion enregistrée." })).toBeVisible();
      await expect(section.getByText("Configurée", { exact: true })).toBeVisible();
      // Le mot de passe saisi est effacé après l'enregistrement et n'est jamais renvoyé par le serveur.
      await expect(champMotDePasse).toHaveValue("");
      await expect(champUrl).toHaveValue(faux.baseUrl);
    });

    await etape("la catégorie par défaut est proposée et enregistrée", async () => {
      const categorie = section.getByLabel("Catégorie par défaut (facultative)");
      await expect(categorie.getByRole("option", { name: "Actualités" })).toBeAttached();
      await categorie.selectOption({ label: "Actualités" });
      await enregistrer.click();
      await expect(section.getByRole("status").filter({ hasText: "Connexion enregistrée." })).toBeVisible();
      await page.reload();
      await expect(section.getByText("Configurée", { exact: true })).toBeVisible();
      await expect(champUrl).toHaveValue(faux.baseUrl);
      await expect(section.getByLabel("Catégorie par défaut (facultative)")).toHaveValue("5");
    });

    await etape("test de la connexion enregistrée (faux serveur local)", async () => {
      await section.getByRole("button", { name: "Tester la connexion" }).click();
      await expect(section.getByRole("status").filter({ hasText: "Connexion réussie" })).toBeVisible();
      await expect(section.getByText(/Dernier test : réussi/)).toBeVisible();
    });

    await etape("suppression de la connexion, avec confirmation", async () => {
      await section.getByRole("button", { name: "Supprimer la connexion" }).click();
      await expect(section.getByRole("alertdialog", { name: "Confirmer la suppression" })).toBeVisible();
      await section.getByRole("button", { name: "Annuler" }).click();
      await expect(section.getByRole("alertdialog")).toHaveCount(0);
      await expect(section.getByText("Configurée", { exact: true })).toBeVisible();
      await section.getByRole("button", { name: "Supprimer la connexion" }).click();
      await section.getByRole("button", { name: "Oui, supprimer" }).click();
      await expect(section.getByRole("status").filter({ hasText: "Connexion supprimée." })).toBeVisible();
      await expect(section.getByText("Non configurée")).toBeVisible();
      await page.reload();
      await expect(section.getByText("Non configurée")).toBeVisible();
      await expect(champUrl).toHaveValue("");
    });
  } finally {
    await faux.close();
  }
});

test("dossier : créer un dossier, y ranger le site, puis le sortir ; la liste des projets suit", async ({ page, request }) => {
  const site = await etape("création d'un site de départ par l'API", () => creerSite(request));
  const dossier = `Dossier ${uniq("e2e")}`;
  const section = page.locator("#dossier");
  const choix = section.getByLabel("Dossier du site");
  const enregistrer = section.getByRole("button", { name: "Enregistrer" });

  await etape("création du dossier depuis la page « Gérer les dossiers »", async () => {
    await page.goto("/seo/dossiers");
    await page.getByLabel("Nom du nouveau dossier").fill(dossier);
    await page.getByRole("button", { name: "Ajouter" }).click();
    await attendreToast(page, `Dossier « ${dossier} » créé`);
    await expect(page.getByText(dossier).first()).toBeVisible();
  });

  await etape("le site est d'abord sans dossier, « Enregistrer » inactif", async () => {
    await page.goto(`/seo/${site.id}/parametres#dossier`);
    await expect(choix).toHaveValue("");
    await expect(enregistrer).toBeDisabled();
  });

  await etape("rangement du site dans le dossier", async () => {
    await choix.selectOption({ label: dossier });
    await expect(enregistrer).toBeEnabled();
    await enregistrer.click();
    await attendreToast(page, "Modifications enregistrées");
    await expect(enregistrer).toBeDisabled();
    await page.reload();
    await expect(choix.locator("option:checked")).toHaveText(dossier);
  });

  await etape("la liste des projets montre le site dans ce dossier", async () => {
    await page.goto("/seo");
    const groupe = page.getByRole("region", { name: new RegExp(dossier) });
    await expect(groupe).toBeVisible();
    await expect(groupe.getByRole("link", { name: site.name }).first()).toBeVisible();
    await expect(groupe).toContainText("1 site");
  });

  await etape("le site est sorti du dossier", async () => {
    await page.goto(`/seo/${site.id}/parametres#dossier`);
    await choix.selectOption({ label: "Sans dossier" });
    await enregistrer.click();
    await attendreToast(page, "Modifications enregistrées");
    await page.goto("/seo");
    await expect(page.getByRole("link", { name: site.name }).first()).toBeVisible();
    await expect(page.getByRole("region", { name: new RegExp(dossier) }).getByRole("link", { name: site.name })).toHaveCount(0);
  });
});
