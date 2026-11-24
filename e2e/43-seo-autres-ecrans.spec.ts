import type { Page } from "@playwright/test";
import { attendreToast, creerSite, etape, expect, test, uniq } from "./support";

/**
 * Écrans SEO « autres » : vue d'ensemble, Search Console, trafic, paysage des positions, audit, backlinks,
 * visibilité IA, originalité, agent, dossiers, opérations, nouveau site.
 *
 * Le serveur de test n'a ni DataForSEO, ni IA, ni Search Console, ni Umami, ni GitHub : chaque action payante ou
 * externe doit répondre par un message clair, jamais par une erreur 500 (le garde-fou de `./support` le vérifie).
 *
 * Actions volontairement NON déclenchées (elles feraient un vrai appel réseau vers le domaine fictif *.example.com) :
 * « Mesurer maintenant » (PageSpeed), « Analyser les pages publiées » (lecture du sitemap du site),
 * « Vérifier la préparation du site » (découverte de la configuration du site). Leur présence est seulement vérifiée.
 */

/** Un seul h1 par page, avec ce nom. */
async function titre(page: Page, nom: string | RegExp) {
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1, name: nom })).toBeVisible();
}

const url = (siteId: string, suite = "") => `/seo/${siteId}${suite}`;

/**
 * Attend la prochaine boîte de confirmation native (window.confirm), vérifie son type et son message, puis l'accepte.
 * À appeler AVANT le clic qui l'ouvre ; attendre la promesse renvoyée après le clic.
 */
async function confirmerNatif(page: Page, message: RegExp) {
  const d = await page.waitForEvent("dialog");
  const vu = { type: d.type(), message: d.message() };
  await d.accept();
  expect(vu.type).toBe("confirm");
  expect(vu.message).toMatch(message);
}

test("vue d'ensemble, Search Console et trafic : états non configurés expliqués", async ({ page, request }) => {
  const site = await creerSite(request);

  await etape("vue d'ensemble : titre unique, sections et explications des sources non reliées", async () => {
    await page.goto(url(site.id));
    await titre(page, "Vue d'ensemble");
    await expect(page.getByText(site.domain).first()).toBeVisible();
    await expect(page.getByText("Aucune propriété Search Console n'est reliée à ce site")).toBeVisible();
    for (const h of ["Positions", "Agent SEO", "Santé du site", "Vitesse", "Alertes ouvertes"]) {
      await expect(page.getByRole("heading", { level: 2, name: h })).toBeVisible();
    }
    await expect(page.getByText("GA4 non relié : à relier dans les paramètres")).toBeVisible();
    await expect(page.getByText("Umami non relié : à relier dans les paramètres")).toBeVisible();
    await expect(page.getByText("Aucun mot-clé suivi", { exact: true })).toBeVisible();
  });

  await etape("la période se change et reste dans l'adresse", async () => {
    await page.getByRole("button", { name: "3 mois", exact: true }).click();
    await expect(page).toHaveURL(/\?.+/);
    await expect(page.getByRole("button", { name: "3 mois", exact: true })).toHaveAttribute("aria-pressed", "true");
    await titre(page, "Vue d'ensemble");
  });

  await etape("navigation latérale vers Search Console : message + lien vers les paramètres", async () => {
    await page.getByRole("link", { name: "Search Console", exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/search-console`));
    await titre(page, "Search Console");
    await expect(page.getByRole("heading", { level: 2, name: "Aucune propriété Search Console n'est reliée à ce site" })).toBeVisible();
    const lien = page.getByRole("link", { name: "Configurer dans les paramètres" });
    await expect(lien).toHaveAttribute("href", new RegExp(`/seo/${site.id}/parametres`));
  });

  await etape("le lien « Configurer dans les paramètres » ouvre bien les paramètres du site", async () => {
    await page.getByRole("link", { name: "Configurer dans les paramètres" }).click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/parametres`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  });

  await etape("trafic organique : sections, GA4 et Umami non reliés expliqués", async () => {
    await page.goto(url(site.id, "/trafic"));
    await titre(page, "Trafic organique");
    for (const h of ["Tendance", "Analyse du trafic organique", "Visites Umami"]) {
      await expect(page.getByRole("heading", { level: 2, name: h })).toBeVisible();
    }
    await expect(page.getByText("GA4 n'est pas relié à ce site.")).toBeVisible();
    await expect(page.getByRole("button", { name: "28 j", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "12 mois", exact: true }).click();
    await expect(page).toHaveURL(/\?.+/);
    await titre(page, "Trafic organique");
  });

  await etape("site inconnu : page introuvable (pas de 500)", async () => {
    const res = await page.goto(url("site-inexistant-e2e"));
    expect(res?.status()).toBeLessThan(500);
    await expect(page.getByRole("heading", { level: 1, name: "Vue d'ensemble" })).toHaveCount(0);
    await expect(page.getByText(/404|introuvable|could not be found/i).first()).toBeVisible();
  });
});

test("positions (paysage) : vue d'ensemble, pages, cannibalisation, éléments SERP", async ({ page, request }) => {
  const site = await creerSite(request);
  await page.goto(url(site.id, "/positions/vue-ensemble"));
  await titre(page, "Positions");

  const onglets = page.getByRole("navigation", { name: "Sous-onglets de Positions" });
  const parcours: Array<{ lien: string; segment: string }> = [
    { lien: "Pages", segment: "pages" },
    { lien: "Cannibalisation", segment: "cannibalisation" },
    { lien: "Éléments SERP", segment: "elements-serp" },
    { lien: "Vue d'ensemble", segment: "vue-ensemble" },
  ];
  for (const { lien, segment } of parcours) {
    await etape(`onglet « ${lien} » : état vide et DataForSEO absent expliqués`, async () => {
      await onglets.getByRole("link", { name: lien, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/positions/${segment}`));
      await expect(onglets.getByRole("link", { name: lien, exact: true })).toHaveAttribute("aria-current", "page");
      await titre(page, "Positions");
      await expect(page.getByText("DataForSEO n'est pas configuré.")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Aucun mot-clé suivi pour le moment" })).toBeVisible();
    });
  }

  await etape("la vue d'ensemble propose d'ajouter des mots-clés (sans lancer de relevé payant)", async () => {
    await expect(page.getByRole("button", { name: "Ajouter et suivre" })).toBeVisible();
  });
});

test("audit : onglets, état « aucun audit », lancement en file puis annulation", async ({ page, request }) => {
  const site = await creerSite(request);
  const onglets = () => page.getByRole("navigation", { name: "Sous-onglets de l'audit" });

  await etape("vue d'ensemble de l'audit : titre unique, planification, aucun audit", async () => {
    await page.goto(url(site.id, "/audit"));
    await titre(page, "Audit technique");
    await expect(page.getByRole("region", { name: "Lancer un audit" })).toBeVisible();
    await expect(page.getByText(/Prochain audit : /)).toBeVisible();
    await expect(page.getByText("Aucun audit", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Lancer un audit" })).toBeEnabled();
  });

  const sousPages: Array<{ lien: string; segment: string; vide: string | RegExp }> = [
    { lien: "Problèmes", segment: "problemes", vide: "Aucun audit" },
    { lien: "Explorateur de pages", segment: "pages", vide: "Aucun audit" },
    { lien: "Rapports thématiques", segment: "rapports", vide: "Aucun audit" },
    { lien: "Comparaison", segment: "comparaison", vide: "Aucun audit" },
    { lien: "Vitesse", segment: "vitesse", vide: "Aucune mesure de vitesse pour l'instant" },
    { lien: "Données structurées", segment: "donnees-structurees", vide: "Aucun audit" },
  ];
  for (const { lien, segment, vide } of sousPages) {
    await etape(`sous-page « ${lien} » : titre unique, onglet actif, état vide expliqué`, async () => {
      await onglets().getByRole("link", { name: lien, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/audit/${segment}$`));
      await expect(onglets().getByRole("link", { name: lien, exact: true })).toHaveAttribute("aria-current", "page");
      await titre(page, "Audit technique");
      await expect(page.getByText(vide, { exact: true }).first()).toBeVisible();
    });
  }

  await etape("vitesse : la mesure est proposée et la clé PageSpeed absente est expliquée (non lancée : appel externe)", async () => {
    await onglets().getByRole("link", { name: "Vitesse", exact: true }).click();
    await expect(page.getByRole("button", { name: "Mesurer maintenant" })).toBeEnabled();
    await expect(page.getByText("La clé PageSpeed Insights n'est pas configurée")).toBeVisible();
  });

  await etape("la synthèse imprimable sans audit explique quoi faire et permet de revenir", async () => {
    await page.goto(url(site.id, "/audit/synthese"));
    await expect(page.getByText("Aucun audit", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Retour à l'audit" }).click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/audit$`));
  });

  await etape("« Lancer un audit » met l'audit en file (le worker n'est pas lancé) et bloque un second lancement", async () => {
    await page.getByRole("button", { name: "Lancer un audit" }).click();
    // Navigateur d'exploration absent : refus clair (400) ; sinon l'audit reste en file.
    const progression = page.getByRole("region", { name: "Progression de l'audit" });
    const refus = page.getByRole("alert").filter({ hasText: /Chromium|navigateur/i });
    await expect(progression.or(refus)).toBeVisible();
    if (await progression.isVisible()) {
      await expect(progression.getByText("En attente")).toBeVisible();
      await expect(page.getByText("Audit lancé")).toBeVisible();
      await expect(page.getByRole("button", { name: "Lancer un audit" })).toBeDisabled();
      await expect(page.getByText("Un audit est en cours : suivez sa progression ci-dessous.")).toBeVisible();

      await etape("l'audit en file survit à un rechargement", async () => {
        await page.reload();
        await expect(page.getByRole("region", { name: "Progression de l'audit" }).getByText("En attente")).toBeVisible();
      });

      await etape("annulation de l'audit en file", async () => {
        await page.getByRole("button", { name: "Annuler" }).click();
        await attendreToast(page, "Audit annulé");
        await expect(page.getByRole("region", { name: "Progression de l'audit" })).toBeHidden();
        await expect(page.getByRole("button", { name: "Lancer un audit" })).toBeEnabled();
      });
    }
  });
});

test("backlinks : relevé payant bloqué et expliqué sans DataForSEO", async ({ page, request }) => {
  const site = await creerSite(request);
  await page.goto(url(site.id, "/backlinks"));

  await etape("titre unique, avertissement sur le coût et sur l'origine des données", async () => {
    await titre(page, "Backlinks");
    // L'en-tête vient du layout (h1 + description) : l'écran ne répète pas « Backlinks » en h2.
    await expect(page.getByRole("heading", { name: "Backlinks" })).toHaveCount(1);
    await expect(page.getByText("Les sites qui font un lien vers le vôtre", { exact: false })).toBeVisible();
    await expect(page.getByText("Un relevé n’est jamais lancé automatiquement", { exact: false })).toBeVisible();
  });

  await etape("identifiants absents : message clair et bouton de relevé désactivé", async () => {
    await expect(page.getByRole("alert").filter({ hasText: "Identifiants DataForSEO absents" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Les identifiants DataForSEO ne sont pas renseignés" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Lancer un relevé/ })).toBeDisabled();
  });

  await etape("le devis détaille chaque ligne et le total", async () => {
    const devis = page.getByRole("list", { name: "Détail du devis" });
    await expect(devis.getByText("Domaines référents")).toBeVisible();
    await expect(devis.getByText("Liens entrants")).toBeVisible();
    await expect(devis.getByText("Textes d'ancre")).toBeVisible();
    await expect(devis.getByText("Total à payer")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Lancer un relevé \(.+\$\)$/ })).toBeVisible();
  });

  await etape("forcer l'actualisation se coche et reste explicite", async () => {
    const case_ = page.getByLabel("Forcer l’actualisation (ignorer le cache de 30 jours)");
    await case_.check();
    await expect(case_).toBeChecked();
    await case_.uncheck();
  });

  await etape("onglet Concurrents : lisible sans relevé, sans erreur", async () => {
    await page.getByRole("tab", { name: "Concurrents" }).click();
    await expect(page.getByRole("tabpanel")).toBeVisible();
    await expect(page.getByRole("tabpanel").getByRole("alert")).toHaveCount(0);
  });

  await etape("l'API refuse le lancement par un message clair, pas par une 500", async () => {
    const res = await request.post(`/api/seo/${site.id}/backlinks/releve`, { data: { maxCostUsd: 1 } });
    // 503 voulu : service DataForSEO non configuré (l'appel via `request` n'est pas surveillé par le garde-fou).
    expect(res.status()).toBe(503);
    const corps = (await res.json()) as { error?: string };
    expect(corps.error ?? "").not.toBe("");
  });
});

test("visibilité IA : IA non configurée expliquée, gestion des invites persistée", async ({ page, request }) => {
  const site = await creerSite(request);
  const invite = `Quelle agence SEO choisir à Abidjan ${uniq("q")} ?`;
  const inviteModifiee = `${invite} (modifiée)`;
  const carte = (texte: string) => page.getByRole("listitem").filter({ hasText: texte });

  await etape("titre unique, avertissement sur la fiabilité et IA absente expliquée", async () => {
    await page.goto(url(site.id, "/visibilite-ia"));
    await titre(page, "Visibilité IA");
    // L'en-tête vient du layout (h1) : l'écran garde seulement la question qui nomme le domaine, sans répéter le titre.
    await expect(page.getByRole("heading", { name: "Visibilité IA" })).toHaveCount(1);
    await expect(page.getByText(`Les assistants d'IA citent-ils ${site.domain} quand on leur pose vos questions ?`)).toBeVisible();
    await expect(page.getByText("elles peuvent être inexactes")).toBeVisible();
    await expect(page.getByText("L'IA n'est pas configurée", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Lancer un relevé" })).toBeDisabled();
    await expect(page.getByRole("link", { name: "Ouvrir Paramètres › IA" })).toHaveAttribute("href", new RegExp(`/seo/${site.id}/parametres#ia`));
    await expect(page.getByRole("heading", { name: "Aucun relevé pour le moment" })).toBeVisible();
  });

  await etape("export CSV indisponible tant qu'il n'y a aucun relevé", async () => {
    await expect(page.getByText("Exporter en CSV")).toBeVisible();
    await expect(page.getByRole("button", { name: "Exporter en CSV" }).or(page.getByRole("link", { name: "Exporter en CSV" }))).toHaveAttribute("aria-disabled", "true");
  });

  await etape("invite trop courte : message de validation, rien n'est créé", async () => {
    await expect(page.getByText("0/20")).toBeVisible();
    await page.getByLabel("Ajouter une invite").fill("abc");
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "au moins 5 caractères" })).toBeVisible();
    await expect(page.getByText("0/20")).toBeVisible();
  });

  await etape("ajout d'une invite valide", async () => {
    await page.getByLabel("Ajouter une invite").fill(invite);
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(carte(invite)).toBeVisible();
    await expect(carte(invite).getByText("Active · saisie à la main")).toBeVisible();
    await expect(page.getByText("1/20")).toBeVisible();
    await expect(page.getByLabel("Ajouter une invite")).toHaveValue("");
  });

  await etape("doublon refusé", async () => {
    await page.getByLabel("Ajouter une invite").fill(invite);
    await page.getByRole("button", { name: "Ajouter", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Cette invite existe déjà." })).toBeVisible();
    await expect(page.getByText("1/20")).toBeVisible();
  });

  await etape("désactivation puis réactivation", async () => {
    await page.getByRole("button", { name: `Désactiver l'invite : ${invite}` }).click();
    await expect(carte(invite).getByText("Désactivée")).toBeVisible();
    await page.getByRole("button", { name: `Activer l'invite : ${invite}` }).click();
    await expect(carte(invite).getByText("Active · saisie à la main")).toBeVisible();
  });

  await etape("modification du texte", async () => {
    await page.getByRole("button", { name: `Modifier l'invite : ${invite}` }).click();
    const champ = page.getByLabel("Texte de l'invite");
    await expect(champ).toHaveValue(invite);
    await champ.fill(inviteModifiee);
    await page.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(carte(inviteModifiee)).toBeVisible();
  });

  await etape("l'invite survit à un rechargement", async () => {
    await page.reload();
    await expect(carte(inviteModifiee)).toBeVisible();
    await expect(page.getByText("1/20")).toBeVisible();
  });

  await etape("lancer un relevé reste bloqué tant que l'IA n'est pas configurée, l'API répond clairement", async () => {
    await expect(page.getByRole("button", { name: "Lancer un relevé" })).toBeDisabled();
    const res = await request.get(`/api/seo/${site.id}/visibilite-ia/devis`);
    expect(res.status()).toBeLessThan(500);
  });

  await etape("import depuis les mots-clés suivis : aucun mot-clé, résultat expliqué", async () => {
    await page.getByRole("button", { name: "Importer depuis les mots-clés suivis" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Aucune invite ajoutée" })).toBeVisible();
    await expect(page.getByText("1/20")).toBeVisible();
  });

  await etape("suppression avec confirmation, persistée", async () => {
    await page.getByRole("button", { name: `Supprimer l'invite : ${inviteModifiee}` }).click();
    await expect(page.getByText("Cette action est définitive.")).toBeVisible();
    await page.getByRole("button", { name: "Annuler", exact: true }).click();
    await expect(carte(inviteModifiee)).toBeVisible();
    await page.getByRole("button", { name: `Supprimer l'invite : ${inviteModifiee}` }).click();
    await page.getByRole("button", { name: "Oui, supprimer" }).click();
    await expect(carte(inviteModifiee)).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("Aucune invite pour le moment.", { exact: false })).toBeVisible();
    await expect(page.getByText("0/20")).toBeVisible();
  });
});

test("originalité et agent SEO : états de départ expliqués", async ({ page, request }) => {
  const site = await creerSite(request);

  await etape("originalité : titre unique, explication de l'analyse, aucune analyse encore", async () => {
    await page.goto(url(site.id, "/originalite"));
    await titre(page, "Originalité des pages publiées");
    await expect(page.getByRole("heading", { level: 2, name: "Aucune analyse pour le moment" })).toBeVisible();
    await expect(page.getByText("l'analyse est gratuite", { exact: false })).toBeVisible();
    // Non cliqué : l'analyse lirait le sitemap du domaine fictif (appel réseau externe).
    await expect(page.getByRole("button", { name: "Analyser les pages publiées" })).toBeEnabled();
  });

  await etape("agent SEO : titre unique et explication quand Umami n'est pas relié", async () => {
    await page.goto(url(site.id, "/agent"));
    await titre(page, "Agent SEO");
    await expect(page.getByText("Reliez ce site à Umami pour confier une analyse à Claude")).toBeVisible();
    await expect(page.getByRole("link", { name: "Ouvrir les paramètres" })).toHaveAttribute("href", new RegExp(`/seo/${site.id}/parametres`));
  });
});

test("dossiers : créer, ranger un site, réordonner, renommer, supprimer", async ({ page, request }) => {
  const a = uniq("dossier-a");
  const b = uniq("dossier-b");
  const renomme = uniq("dossier-renomme");
  const site = await creerSite(request);
  const noms = async () => (await page.locator("li span.truncate").allTextContents()).map((t) => t.trim());

  await etape("titre unique et bouton « Ajouter » inactif tant que le nom est vide", async () => {
    await page.goto("/seo/dossiers");
    await titre(page, "Dossiers");
    await expect(page.getByRole("button", { name: "Ajouter", exact: true })).toBeDisabled();
    await page.getByLabel("Nom du nouveau dossier").fill("   ");
    await expect(page.getByRole("button", { name: "Ajouter", exact: true })).toBeDisabled();
  });

  await etape("création de deux dossiers", async () => {
    for (const nom of [a, b]) {
      await page.getByLabel("Nom du nouveau dossier").fill(nom);
      await page.getByRole("button", { name: "Ajouter", exact: true }).click();
      await attendreToast(page, `Dossier « ${nom} » créé`);
      await expect(page.getByLabel("Nom du nouveau dossier")).toHaveValue("");
    }
    await expect(page.getByText(a, { exact: true })).toBeVisible();
    await expect(page.getByText(b, { exact: true })).toBeVisible();
  });

  await etape("un site rangé dans le dossier est compté et nommé", async () => {
    const dossiers = (await (await request.get("/api/seo/sites/folders")).json()) as Array<{ id: string; name: string }>;
    const dossierA = dossiers.find((d) => d.name === a);
    expect(dossierA).toBeTruthy();
    const res = await request.patch(`/api/seo/sites/${site.id}`, { data: { folderId: dossierA!.id } });
    expect(res.ok()).toBe(true);
    await page.reload();
    const ligne = page.getByRole("listitem").filter({ hasText: a });
    await expect(ligne).toContainText("1 site");
    await expect(ligne).toContainText(site.name);
  });

  await etape("réordonnancement : « Monter » puis persistance au rechargement", async () => {
    const avant = await noms();
    expect(avant.indexOf(a)).toBeLessThan(avant.indexOf(b));
    // La liste est mise à jour de façon optimiste : on attend la réponse du PUT /ordre avant de recharger,
    // sinon le rechargement peut partir avant l'enregistrement et relire l'ancien ordre.
    const enregistre = page.waitForResponse((r) => r.url().includes("/api/seo/sites/folders/ordre") && r.request().method() === "PUT");
    await page.getByRole("button", { name: `Monter le dossier « ${b} »` }).click();
    expect((await enregistre).ok()).toBe(true);
    await expect.poll(async () => {
      const n = await noms();
      return n.indexOf(b) < n.indexOf(a);
    }).toBe(true);
    await page.reload();
    await expect(page.getByText(b, { exact: true })).toBeVisible();
    const apres = await noms();
    expect(apres.indexOf(b)).toBeLessThan(apres.indexOf(a));
    await expect(page.getByRole("button", { name: `Monter le dossier « ${b} »` }).or(page.getByRole("button", { name: `Descendre le dossier « ${a} »` })).first()).toBeVisible();
  });

  await etape("renommage : annulation puis enregistrement, persisté", async () => {
    await page.getByRole("button", { name: `Renommer le dossier « ${b} »` }).click();
    await page.getByLabel(`Nouveau nom du dossier « ${b} »`).fill("zzz-annule");
    await page.getByRole("button", { name: "Annuler le renommage" }).click();
    await expect(page.getByText(b, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: `Renommer le dossier « ${b} »` }).click();
    await page.getByLabel(`Nouveau nom du dossier « ${b} »`).fill(renomme);
    await page.getByRole("button", { name: `Enregistrer le nom du dossier « ${b} »` }).click();
    await expect(page.getByText(renomme, { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByText(renomme, { exact: true })).toBeVisible();
    await expect(page.getByText(b, { exact: true })).toHaveCount(0);
  });

  await etape("suppression avec confirmation : le site rangé n'est pas supprimé", async () => {
    await page.getByRole("button", { name: `Supprimer le dossier « ${a} »` }).click();
    const dialogue = page.getByRole("dialog");
    await expect(dialogue.getByText(`Supprimer le dossier « ${a} » ?`)).toBeVisible();
    await expect(dialogue.getByText("Son site ne sera pas supprimé")).toBeVisible();
    await dialogue.getByRole("button", { name: "Annuler" }).click();
    await expect(dialogue).toBeHidden();
    await expect(page.getByText(a, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: `Supprimer le dossier « ${a} »` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
    await attendreToast(page, `Dossier « ${a} » supprimé`);
    await expect(page.getByText(a, { exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: `Supprimer le dossier « ${renomme} »` }).click();
    await expect(page.getByRole("dialog").getByText("Ce dossier ne contient aucun site.")).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
    await attendreToast(page, `Dossier « ${renomme} » supprimé`);

    await page.reload();
    await expect(page.getByText(a, { exact: true })).toHaveCount(0);
    await expect(page.getByText(renomme, { exact: true })).toHaveCount(0);
    const survivant = await request.get(`/api/seo/sites/${site.id}`);
    expect(survivant.ok()).toBe(true);
  });
});

test("nouveau site : validation du formulaire (aucun site créé)", async ({ page, request }) => {
  const domaineEssai = `${uniq("validation")}.example.com`;

  await page.goto("/seo/nouveau");
  await etape("titre unique, formulaire étiqueté", async () => {
    await titre(page, "Nouveau site");
    await expect(page.getByRole("heading", { level: 2, name: "Créer un site à la main" })).toBeVisible();
    await expect(page.getByLabel("Domaine ou adresse du site")).toBeVisible();
    await expect(page.getByLabel("Pays")).toHaveValue("ci");
    await expect(page.getByLabel("Langue")).toHaveValue("fr");
  });

  await etape("domaine vide : message sur le champ", async () => {
    await page.getByRole("button", { name: "Créer le site" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Saisissez le domaine ou l'adresse du site." })).toBeVisible();
    await expect(page.getByLabel("Domaine ou adresse du site")).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/seo\/nouveau$/);
  });

  await etape("domaine invalide : message du serveur, la saisie est conservée", async () => {
    await page.getByLabel("Domaine ou adresse du site").fill("pas un domaine");
    await page.getByRole("button", { name: "Créer le site" }).click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.getByRole("alert").first()).toContainText(/domaine/i);
    await expect(page.getByLabel("Domaine ou adresse du site")).toHaveValue("pas un domaine");
    await expect(page).toHaveURL(/\/seo\/nouveau$/);
  });

  await etape("sous-dossier suivi sans chemin : message avant tout envoi", async () => {
    await page.getByLabel("Domaine ou adresse du site").fill(domaineEssai);
    await page.getByLabel("Portée suivie").selectOption({ label: "Sous-dossier" });
    await page.getByRole("button", { name: "Créer le site" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Saisissez le sous-dossier suivi" })).toBeVisible();
  });

  await etape("« Autre code ISO… » ouvre une saisie de deux lettres", async () => {
    await page.getByLabel("Pays", { exact: true }).selectOption({ label: "Autre code ISO…" });
    await expect(page.getByLabel("Pays : code ISO à deux lettres")).toBeVisible();
    await page.getByLabel("Pays : code ISO à deux lettres").fill("GH12");
    await expect(page.getByLabel("Pays : code ISO à deux lettres")).toHaveValue("gh");
  });

  await etape("importer depuis Umami sans Umami : message clair", async () => {
    await page.getByRole("button", { name: "Importer depuis Umami" }).first().click();
    await attendreToast(page, /Umami/);
  });

  await etape("aucun site n'a été créé par ces essais", async () => {
    const { sites } = (await (await request.get("/api/seo/sites")).json()) as { sites: Array<{ domain: string }> };
    expect(sites.some((s) => s.domain === domaineEssai || s.domain === "pas un domaine")).toBe(false);
  });
});

test("opérations SEO : actions locales persistées, actions externes expliquées", async ({ page, request }) => {
  const site = await creerSite(request, { name: uniq("Operations") });
  const section = (titreSection: string) => page.locator("section").filter({ has: page.getByRole("heading", { name: titreSection }) });
  // Le conteneur d'annonce de route de Next est aussi un role="alert" : on filtre toujours par texte.
  const alerte = (texte: string | RegExp) => page.getByRole("alert").filter({ hasText: texte });

  await etape("titre unique, choix du site, indicateurs à zéro", async () => {
    await page.goto("/seo/operations");
    await titre(page, "Opérations SEO");
    await page.getByLabel("Site", { exact: true }).selectOption({ label: site.name });
    await expect(page.getByRole("heading", { level: 2, name: "Préparation et capacités" })).toBeVisible();
    await expect(page.getByText("Corrections vérifiées", { exact: true })).toBeVisible();
    await expect(page.getByText("Qualification à effectuer")).toBeVisible();
    await expect(page.getByText("Aucune recommandation en attente à diagnostiquer.")).toBeVisible();
    await expect(page.getByText("Aucune collecte analytique enregistrée.")).toBeVisible();
  });

  await etape("re-choisir le site déjà affiché ne bloque pas l'écran sur « Chargement… »", async () => {
    // Régression : le changement de site vidait les données même pour le site courant, sans relancer le chargement.
    await page.getByLabel("Site", { exact: true }).selectOption({ label: site.name });
    await expect(page.getByRole("heading", { level: 2, name: "Préparation et capacités" })).toBeVisible();
    await expect(page.getByText("Chargement des opérations…")).toHaveCount(0);
  });

  await etape("la page n'a qu'un seul repère « main »", async () => {
    await expect(page.getByRole("main")).toHaveCount(1);
  });

  await etape("actualiser recharge les données", async () => {
    await page.getByRole("button", { name: "Actualiser" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "Préparation et capacités" })).toBeVisible();
  });

  await etape("activer une capacité sans qualification : confirmation demandée, puis refus expliqué", async () => {
    // Master demande confirmation (window.confirm) avant d'activer une capacité ou de rechercher les sources.
    const confirmation = confirmerNatif(page, /^Activer « .+ » pour ce site \?/);
    await section("Préparation et capacités").getByRole("button", { name: /^Activer : / }).first().click();
    await confirmation;
    await expect(alerte("Qualification du site absente ou périmée")).toBeVisible();
  });

  await etape("rechercher les sources accessibles : confirmation, lecture locale, résultat affiché", async () => {
    const confirmation = confirmerNatif(page, /^Rechercher les sources accessibles \?/);
    await section("Sources des résultats métier").getByRole("button", { name: "Rechercher les sources accessibles" }).click();
    await confirmation;
    await expect(page.getByText("Résultat de la configuration ou de la recherche")).toBeVisible();
  });

  await etape("base métier : source non HTTPS refusée avec un message", async () => {
    const s = section("Base métier validée");
    await s.getByLabel("Source HTTPS ou fichier base/").fill("http://pas-https.example.com");
    await s.getByLabel("Fait ou affirmation interdite").fill("Le plan Pro coûte 25 000 FCFA par mois.");
    await s.getByLabel("À revoir le").fill("2027-06-30");
    await s.getByRole("button", { name: "Enregistrer le fait" }).click();
    await expect(alerte("URL HTTPS ou chemin base/ requis")).toBeVisible();
  });

  const fait = `Le plan Pro de ${uniq("offre")} coûte 25 000 FCFA par mois.`;
  await etape("base métier : fait enregistré, validé et persisté", async () => {
    const s = section("Base métier validée");
    await s.getByLabel("Source HTTPS ou fichier base/").fill("https://exemple.com/tarifs");
    await s.getByLabel("Fait ou affirmation interdite").fill(fait);
    await s.getByLabel("Source vérifiée").check();
    await s.getByRole("button", { name: "Enregistrer le fait" }).click();
    await expect(s.getByText(fait, { exact: false })).toContainText("Validé");
    await page.reload();
    await page.getByLabel("Site", { exact: true }).selectOption({ label: site.name });
    await expect(section("Base métier validée").getByText(fait, { exact: false })).toBeVisible();
  });

  const objectif = uniq("Objectif");
  await etape("objectif métier : enregistré avec sa cible", async () => {
    const s = section("Objectifs métier");
    await s.getByLabel("Nom", { exact: true }).fill(objectif);
    await s.getByLabel("Cible").fill("40");
    await s.getByLabel("Pays ISO (2 ou 3 lettres)").fill("ci");
    await s.getByRole("button", { name: "Enregistrer l’objectif" }).click();
    await expect(s.getByText(objectif, { exact: false })).toContainText("cible 40");
  });

  await etape("planification d'une collecte : active et visible", async () => {
    const s = section("Couverture et fraîcheur des sources");
    await s.locator('select[name="kind"]').selectOption("BACKLINKS");
    await s.getByLabel("Planification active").check();
    await s.getByRole("button", { name: "Enregistrer", exact: true }).click();
    // Master affiche le libellé du type (« Backlinks ») au lieu du code BACKLINKS.
    await expect(s.getByRole("listitem").filter({ hasText: /^Backlinks · Active · toutes les 168 h/ })).toBeVisible();
  });

  await etape("planification hors limites : message de validation", async () => {
    const s = section("Couverture et fraîcheur des sources");
    await s.getByLabel("Intervalle en heures").evaluate((el: HTMLInputElement) => el.removeAttribute("min"));
    await s.getByLabel("Intervalle en heures").fill("2");
    await s.getByRole("button", { name: "Enregistrer", exact: true }).click();
    await expect(alerte(/24|intervalle|supérieur|inférieur|Too (small|big)|grand|petit/i)).toBeVisible();
  });

  await etape("demande d'inspection d'URL : mise en file (Search Console absente, aucun appel externe)", async () => {
    const s = section("Indexation et passages des robots");
    await s.getByLabel("URL à inspecter").fill(`https://${site.domain}/`);
    await s.getByRole("button", { name: /Demander l.inspection/ }).click();
    await expect(section("Couverture et fraîcheur des sources").getByRole("cell", { name: /URL_INSPECTION/ })).toBeVisible();
  });

  await etape("décision éditoriale : comparaison des opportunités (calcul local)", async () => {
    const s = section("Décisions éditoriales et publications");
    await s.getByLabel("Requête à travailler").fill("agence seo abidjan");
    await s.getByRole("button", { name: "Comparer les opportunités" }).click();
    await expect(s.locator("pre")).toBeVisible();
  });
});
