import fs from "node:fs";
import path from "node:path";
import type { APIRequestContext, Page } from "@playwright/test";
import { creerSite, etape, expect, test, uniq } from "./support";

// Parcours e2e de TOUTES les pages de l'application : chaque route de src/app/**/page.tsx est ouverte comme un
// utilisateur l'ouvrirait, avec les données nécessaires créées par l'API locale (aucun service externe configuré).
// Pour chaque page : statut 200 (ou redirection attendue), un seul h1 visible et non vide, un <title> non vide,
// un landmark <main>, aucun texte d'erreur brute ; le garde-fou (console, exceptions, HTTP >= 500) reste vert.

type Zone = "accueil" | "projets" | "sessions" | "crm" | "youtube" | "seo" | "site" | "acces";

/**
 * Toutes les routes de l'application (motif = chemin du fichier page.tsx sous src/app) et le h1 attendu.
 * Le test « garde » échoue si une page du dépôt manque ici : toute nouvelle page doit être ajoutée au parcours.
 * Pour une page qui redirige (/sites, /login…), le h1 attendu est celui de la page d'arrivée.
 */
const ROUTES: Array<{ motif: string; zone: Zone; h1: RegExp }> = [
  { motif: "/", zone: "accueil", h1: /^Centre de pilotage$/ },
  { motif: "/inbox", zone: "accueil", h1: /^Boîte globale$/ },
  { motif: "/accounts", zone: "accueil", h1: /^Comptes email$/ },
  { motif: "/alerts", zone: "accueil", h1: /^Alertes WhatsApp$/ },
  { motif: "/projects", zone: "projets", h1: /^Projets$/ },
  { motif: "/projects/[id]", zone: "projets", h1: /^Projet e2e/ },
  { motif: "/runs/[id]", zone: "projets", h1: /^Run de parcours e2e$/ },
  { motif: "/sessions", zone: "sessions", h1: /^Sessions Claude$/ },
  { motif: "/sessions/[id]", zone: "sessions", h1: /^Session introuvable$/ },
  { motif: "/crm", zone: "crm", h1: /^CRM & Gestion des Événements$/ },
  { motif: "/crm/contacts", zone: "crm", h1: /^Prospects & Contacts$/ },
  { motif: "/crm/contacts/[id]", zone: "crm", h1: /^Awa Parcours/ },
  { motif: "/crm/demandes", zone: "crm", h1: /^Demandes des sites$/ },
  { motif: "/crm/products", zone: "crm", h1: /^Catalogue Produits & Services$/ },
  { motif: "/events", zone: "crm", h1: /^Événements & Présentations$/ },
  { motif: "/events/campaigns", zone: "crm", h1: /^Campagnes d'Événements$/ },
  { motif: "/events/[id]", zone: "crm", h1: /^Petit-déjeuner e2e/ },
  { motif: "/rsvp/[token]", zone: "crm", h1: /^Petit-déjeuner e2e/ },
  { motif: "/youtube", zone: "youtube", h1: /^YouTube$/ },
  { motif: "/youtube/ideas", zone: "youtube", h1: /^Idées de vidéos$/ },
  { motif: "/youtube/[id]", zone: "youtube", h1: /^Chaîne introuvable$/ },
  { motif: "/youtube/videos/[videoId]", zone: "youtube", h1: /^Vidéo introuvable$/ },
  { motif: "/seo", zone: "seo", h1: /^Projets$/ },
  { motif: "/seo/nouveau", zone: "seo", h1: /^Nouveau site$/ },
  { motif: "/seo/dossiers", zone: "seo", h1: /^Dossiers$/ },
  { motif: "/seo/operations", zone: "seo", h1: /^Opérations SEO$/ },
  { motif: "/seo/superviseur", zone: "seo", h1: /^Superviseur SEO$/ },
  { motif: "/seo/autopilote", zone: "seo", h1: /^Journal des actions$/ },
  { motif: "/seo/autopilote/reglages", zone: "seo", h1: /^Réglages de l'autopilote$/ },
  { motif: "/seo/[siteId]", zone: "site", h1: /^Vue d'ensemble$/ },
  { motif: "/seo/[siteId]/actions", zone: "site", h1: /^Actions$/ },
  { motif: "/seo/[siteId]/agent", zone: "site", h1: /^Agent SEO$/ },
  { motif: "/seo/[siteId]/alertes", zone: "site", h1: /^Alertes$/ },
  { motif: "/seo/[siteId]/audit", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/audit/comparaison", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/audit/donnees-structurees", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/audit/pages", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/audit/problemes", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/audit/rapports", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/audit/synthese", zone: "site", h1: /^Synthèse de l'audit$/ }, // document plein écran : le h1 du layout est rendu inerte
  { motif: "/seo/[siteId]/audit/vitesse", zone: "site", h1: /^Audit technique$/ },
  { motif: "/seo/[siteId]/autopilote", zone: "site", h1: /^État des lieux$/ },
  { motif: "/seo/[siteId]/backlinks", zone: "site", h1: /^Backlinks$/ },
  { motif: "/seo/[siteId]/concurrents", zone: "site", h1: /^Concurrents$/ },
  { motif: "/seo/[siteId]/mots-cles", zone: "site", h1: /^Recherche de mots-clés$/ },
  { motif: "/seo/[siteId]/mots-cles/idees", zone: "site", h1: /^Recherche de mots-clés$/ },
  { motif: "/seo/[siteId]/mots-cles/listes", zone: "site", h1: /^Recherche de mots-clés$/ },
  { motif: "/seo/[siteId]/mots-cles/strategie", zone: "site", h1: /^Recherche de mots-clés$/ },
  { motif: "/seo/[siteId]/originalite", zone: "site", h1: /^Originalité des pages publiées$/ },
  { motif: "/seo/[siteId]/parametres", zone: "site", h1: /^Paramètres$/ },
  { motif: "/seo/[siteId]/positions", zone: "site", h1: /^Positions$/ },
  { motif: "/seo/[siteId]/positions/cannibalisation", zone: "site", h1: /^Positions$/ },
  { motif: "/seo/[siteId]/positions/elements-serp", zone: "site", h1: /^Positions$/ },
  { motif: "/seo/[siteId]/positions/pages", zone: "site", h1: /^Positions$/ },
  { motif: "/seo/[siteId]/positions/vue-ensemble", zone: "site", h1: /^Positions$/ },
  { motif: "/seo/[siteId]/rapports", zone: "site", h1: /^Rapports$/ },
  { motif: "/seo/[siteId]/rapports/[reportId]", zone: "site", h1: /^Rapports$/ },
  { motif: "/seo/[siteId]/redaction", zone: "site", h1: /^Rédaction$/ },
  { motif: "/seo/[siteId]/redaction/[docId]", zone: "site", h1: /^Rédaction$/ },
  { motif: "/seo/[siteId]/redaction/fiche-site", zone: "site", h1: /^Rédaction$/ },
  { motif: "/seo/[siteId]/redaction/optimiser", zone: "site", h1: /^Rédaction$/ },
  { motif: "/seo/[siteId]/search-console", zone: "site", h1: /^Search Console$/ },
  { motif: "/seo/[siteId]/trafic", zone: "site", h1: /^Trafic organique$/ },
  { motif: "/seo/[siteId]/visibilite-ia", zone: "site", h1: /^Visibilité IA$/ },
  { motif: "/sites", zone: "acces", h1: /^Projets$/ },
  { motif: "/sites/[id]", zone: "acces", h1: /^Projets$/ },
  { motif: "/login", zone: "acces", h1: /^Centre de pilotage$/ },
  // Sans mot de passe configuré (e2e), /api/auth/2fa/begin répond 401 : la page part vers /login, qui renvoie à l'accueil.
  // L'écran « Protège ton accès » lui-même est couvert par la spec auth (e2e-auth/60-connexion-2fa.spec.ts).
  { motif: "/setup/2fa", zone: "acces", h1: /^Centre de pilotage$/ },
];

const routesDe = (zone: Zone) => ROUTES.filter((r) => r.zone === zone);
const h1De = (motif: string) => ROUTES.find((r) => r.motif === motif)!.h1;

// next dev compile chaque page à sa première visite (plusieurs secondes) : une zone de 10 pages dépasse vite 2 min.
test.describe.configure({ timeout: 5 * 60_000 });

/** Textes qui trahissent une erreur brute (écran Next par défaut, trace de pile, exception non rattrapée). */
const ERREUR_BRUTE =
  /Application error|Unhandled Runtime Error|Unhandled|Internal Server Error|This page could not be found|TypeError|ReferenceError|SyntaxError|\bat \S+ \(\S+:\d+:\d+\)|undefined is not|Cannot read propert/;

/** Remplace les segments dynamiques ([id], [siteId]…) d'un motif par les valeurs fournies. */
function remplir(motif: string, valeurs: Record<string, string>): string {
  return motif.replace(/\[(\w+)\]/g, (_m, nom: string) => {
    const v = valeurs[nom];
    if (v === undefined) throw new Error(`valeur manquante pour [${nom}] dans ${motif}`);
    return encodeURIComponent(v);
  });
}

/**
 * Ouvre une page et vérifie le socle commun : statut, URL d'arrivée, landmark main, un seul h1 visible et non vide,
 * title non vide, aucun texte d'erreur brute, contenu non vide, aucun autre titre qui répète le h1. Renvoie le texte du h1.
 * Les titres sont ceux de l'arbre d'accessibilité (getByRole) : un titre masqué par aria-hidden / inert (coquille
 * recouverte par la synthèse imprimable) ne compte pas.
 * Les éléments sont comptés avant d'être lus : sans h1 ou sans main, l'échec est immédiat et explicite (lire le texte
 * d'un élément absent attendrait l'actionTimeout, 30 s, avant une erreur peu parlante).
 */
async function verifierPage(
  page: Page,
  url: string,
  opts: { h1?: RegExp | null; urlFinale?: RegExp; repetitionToleree?: string } = {},
): Promise<string> {
  const res = await page.goto(url);
  expect(res, `réponse de ${url}`).not.toBeNull();
  expect(res!.status(), `statut HTTP de ${url}`).toBe(200);
  if (opts.urlFinale) await expect(page, `URL d'arrivée de ${url}`).toHaveURL(opts.urlFinale);
  // Délai élargi pour cette seule attente : sur les écrans rendus côté client (fiche prospect, chaîne YouTube…), le h1
  // n'apparaît qu'après la réponse d'une route d'API que next dev compile à son premier appel, pendant cette même visite
  // (mesuré à 19–28 s sous charge, nouvel essai de react-query compris : au-delà des 20 s par défaut de `expect`).
  if (opts.h1) await expect(page.getByRole("heading", { level: 1, name: opts.h1 }), `h1 attendu sur ${url}`).toBeVisible({ timeout: 60_000 });
  // Vérifications « douces » : toutes les pages de la zone sont parcourues et chaque défaut est listé dans le rapport.
  const h1 = page.getByRole("heading", { level: 1 });
  await expect.soft(h1, `un seul h1 visible sur ${url}`).toHaveCount(1);
  const nbH1 = await h1.count();
  expect.soft(nbH1, `aucun h1 visible sur ${url}`).toBeGreaterThan(0);
  const texteH1 = nbH1 > 0 ? ((await h1.first().textContent()) ?? "").trim() : "";
  if (nbH1 > 0) expect.soft(texteH1, `h1 non vide sur ${url}`).not.toBe("");
  if (texteH1) {
    // Un écran placé sous un layout qui porte déjà le h1 ne doit pas répéter ce titre (doublon visuel).
    const repetitions = await page
      .getByRole("heading")
      .evaluateAll(
        (els, t) =>
          els
            .filter((e) => e.tagName !== "H1" && e.getAttribute("aria-level") !== "1")
            .map((e) => (e.textContent ?? "").trim())
            .filter((x) => x === t),
        texteH1,
      );
    const attendu = opts.repetitionToleree === texteH1 ? [texteH1] : [];
    expect.soft(repetitions, `aucun autre titre ne répète le h1 « ${texteH1} » sur ${url}`).toEqual(attendu);
  }
  await expect.soft(page, `<title> non vide sur ${url}`).toHaveTitle(/\S/);
  const main = page.getByRole("main");
  await expect.soft(main, `un landmark main sur ${url}`).toHaveCount(1);
  const nbMain = await main.count();
  expect.soft(nbMain, `aucun landmark main sur ${url}`).toBeGreaterThan(0);
  if (nbMain > 0) {
    const texte = await main.first().innerText();
    expect.soft(texte, `aucune erreur brute sur ${url}`).not.toMatch(ERREUR_BRUTE);
    expect.soft(texte.replace(/\s+/g, " ").trim().length, `contenu lisible sur ${url}`).toBeGreaterThan(20);
  }
  test.info().annotations.push({ type: "page", description: `${url} → h1 « ${texteH1} » · title « ${await page.title()} »` });
  return texteH1;
}

/** Vérifie chaque route d'une zone avec les valeurs de paramètres données (une étape par page). */
async function parcourir(page: Page, zone: Zone, valeurs: Record<string, string>, sauf: string[] = []) {
  for (const r of routesDe(zone)) {
    if (sauf.includes(r.motif)) continue;
    const url = remplir(r.motif, valeurs);
    await etape(`${r.motif} (${url})`, () => verifierPage(page, url, { h1: r.h1, repetitionToleree: REPETITIONS_TOLEREES[r.motif] }));
  }
}

/**
 * Répétitions du h1 tolérées, une par page et justifiée : ce ne sont pas des en-têtes d'écran mais des titres de carte.
 * Toute autre répétition fait échouer le parcours.
 */
const REPETITIONS_TOLEREES: Record<string, string> = {
  // Carte de lancement (src/components/seo/audit/run-panel.tsx, h2 « Audit technique » avec le bouton « Lancer un audit ») :
  // titre de carte, pas un doublon de l'en-tête ; un nouveau libellé est un choix éditorial laissé à l'utilisateur.
  "/seo/[siteId]/audit": "Audit technique",
};

async function postJson<T>(request: APIRequestContext, url: string, data: unknown): Promise<T> {
  const res = await request.post(url, { data });
  if (res.status() !== 201 && res.status() !== 200) throw new Error(`POST ${url} : ${res.status()} ${await res.text()}`);
  return (await res.json()) as T;
}

/**
 * Page « introuvable » propre : message explicite, un seul h1, un lien de retour, jamais de 500 ni d'erreur brute.
 * `message` : titre (h1, ou h2 sous un layout qui porte déjà le h1) ou texte d'alerte ; `h1` : h1 attendu s'il diffère.
 */
async function verifierIntrouvable(page: Page, url: string, opts: { message: RegExp; h1?: RegExp; retour: RegExp }) {
  const res = await page.goto(url);
  // Le module SEO a des loading.tsx : la réponse est diffusée (streaming), donc notFound() y répond 200, pas 404
  // (comportement documenté de Next, voir node_modules/next/dist/docs/…/not-found.md). Seul le 5xx est interdit.
  expect(res!.status(), `statut de ${url}`).toBeLessThan(500);
  await expect(page.getByRole("main").getByText(opts.message).first(), `message introuvable sur ${url}`).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: opts.h1 ?? opts.message }), `h1 sur ${url}`).toBeVisible();
  await expect(page.locator("h1:visible"), `un seul h1 sur ${url}`).toHaveCount(1);
  await expect(page.getByRole("main")).toHaveCount(1);
  await expect(page).toHaveTitle(/\S/);
  expect(await page.getByRole("main").innerText()).not.toMatch(ERREUR_BRUTE);
  const retour = page.getByRole("main").getByRole("link", { name: opts.retour });
  await expect(retour, `lien de retour sur ${url}`).toBeVisible();
  return retour;
}

// ─────────────────────────────────────────────────────────────────────────────

test("garde : chaque page.tsx du dépôt est couverte par le parcours", async () => {
  const racine = path.resolve(__dirname, "..", "src", "app");
  const trouvees: string[] = [];
  const explorer = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) explorer(p);
      else if (e.name === "page.tsx") {
        const rel = path.relative(racine, path.dirname(p)).split(path.sep).join("/");
        trouvees.push(rel ? `/${rel}` : "/");
      }
    }
  };
  explorer(racine);
  const couvertes = ROUTES.map((r) => r.motif);
  expect(new Set(couvertes).size, "aucune route en double dans ROUTES").toBe(couvertes.length);
  expect(trouvees.filter((t) => !couvertes.includes(t)), "pages du dépôt absentes du parcours (à ajouter à ROUTES)").toEqual([]);
  expect(couvertes.filter((c) => !trouvees.includes(c)), "routes du parcours sans page.tsx (à retirer de ROUTES)").toEqual([]);
});

test("pages : accueil, boîte globale, comptes, alertes", async ({ page }) => {
  await parcourir(page, "accueil", {});
});

test("pages : projets, kanban et suivi d'un run Claude", async ({ page, request }) => {
  const depot = `e2e/${uniq("depot")}`;
  const projet = await etape("création d'un projet relié à un dépôt et d'une carte par l'API", async () => {
    const p = await postJson<{ id: string; name: string }>(request, "/api/projects", { name: uniq("Projet e2e"), repos: [depot] });
    await postJson(request, `/api/projects/${p.id}/cards`, { title: "Carte de parcours e2e" });
    return p;
  });
  // Le run est seulement mis en file (le relais du VPS n'est jamais lancé en e2e) : la page de suivi doit l'afficher.
  const run = await etape("création d'un run Claude en file d'attente par l'API", () =>
    postJson<{ id: string }>(request, `/api/projects/${projet.id}/runs`, { repo: depot, title: "Run de parcours e2e" }),
  );
  await parcourir(page, "projets", { id: projet.id }, ["/runs/[id]"]);
  await etape("/runs/[id] : suivi du run en file", () => verifierPage(page, `/runs/${run.id}`, { h1: h1De("/runs/[id]") }));
  await etape("le kanban montre la carte créée", async () => {
    await page.goto(`/projects/${projet.id}`);
    await expect(page.getByText("Carte de parcours e2e").first()).toBeVisible();
  });
});

test("pages : sessions Claude (liste vide, session inconnue)", async ({ page }) => {
  // Une session n'est créée que par l'agent du PC (POST /api/ingest/sessions avec INGEST_TOKEN, vide en e2e) :
  // on vérifie la liste vide et la page d'une session inconnue.
  await parcourir(page, "sessions", { id: "session-inexistante" });
});

test("pages : CRM, produits, événements et invitation publique", async ({ page, request }) => {
  const donnees = await etape("création d'un prospect, d'un produit, d'un événement et d'un invité par l'API", async () => {
    const contact = await postJson<{ id: string }>(request, "/api/crm/contacts", { firstName: "Awa", lastName: uniq("Parcours"), email: `${uniq("awa")}@example.com` });
    const produit = await postJson<{ id: string }>(request, "/api/products", { name: uniq("Offre e2e"), kind: "SERVICE" });
    const evenement = await postJson<{ id: string }>(request, "/api/events", {
      title: uniq("Petit-déjeuner e2e"),
      productId: produit.id,
      venueName: "Hôtel du Plateau",
      startsAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    });
    await postJson(request, `/api/events/${evenement.id}/guests`, { contactIds: [contact.id] });
    const detail = (await (await request.get(`/api/events/${evenement.id}`)).json()) as { guests?: Array<{ rsvpUrl: string }> };
    const rsvpUrl = detail.guests?.[0]?.rsvpUrl;
    if (!rsvpUrl) throw new Error(`invité sans lien de réponse : ${JSON.stringify(detail).slice(0, 300)}`);
    return { contact, evenement, token: rsvpUrl.split("/rsvp/")[1] };
  });
  await parcourir(page, "crm", { token: donnees.token }, ["/crm/contacts/[id]", "/events/[id]"]);
  await etape("/crm/contacts/[id] : fiche du prospect créé", () => verifierPage(page, `/crm/contacts/${donnees.contact.id}`, { h1: h1De("/crm/contacts/[id]") }));
  await etape("/events/[id] : détail de l'événement créé", () => verifierPage(page, `/events/${donnees.evenement.id}`, { h1: h1De("/events/[id]") }));
});

test("pages : YouTube (vue d'ensemble, idées, chaîne et vidéo inconnues)", async ({ page }) => {
  // Une chaîne ou une vidéo ne se crée qu'avec l'API YouTube / Google OAuth (non configurés en e2e).
  await parcourir(page, "youtube", { id: "chaine-inexistante", videoId: "video-inexistante" });
});

test("pages : module SEO hors site", async ({ page, request }) => {
  await etape("création d'un site pour que la liste ne soit pas vide", () => creerSite(request));
  await parcourir(page, "seo", {});
});

test("pages : toutes les pages d'un site SEO", async ({ page, request }) => {
  test.setTimeout(15 * 60_000); // 35 pages, chacune compilée par next dev à sa première visite
  const site = await etape("création d'un site par l'API", () => creerSite(request));
  const { reportId, docId } = await etape("création d'un rapport et d'un document de rédaction par l'API", async () => {
    const r = await postJson<{ report: { id: string } }>(request, `/api/seo/${site.id}/rapports`, { name: "Rapport de parcours e2e" });
    const d = await postJson<{ document: { id: string } }>(request, `/api/seo/${site.id}/redaction/documents`, { keyword: "agence web abidjan" });
    return { reportId: r.report.id, docId: d.document.id };
  });
  await parcourir(page, "site", { siteId: site.id, reportId, docId });
  // Le layout porte le h1 et la description ; une fois les données chargées, l'écran ne répète ni l'un ni l'autre
  // mais garde ce qui lui est propre (question sur le domaine, export).
  await etape("Backlinks chargé : titre et description affichés une seule fois", async () => {
    await page.goto(`/seo/${site.id}/backlinks`);
    await expect(page.getByText("Les données viennent de DataForSEO.", { exact: false })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Backlinks", exact: true })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Backlinks", level: 1, exact: true })).toBeVisible();
    await expect(page.getByText("Les sites qui font un lien vers le vôtre", { exact: false })).toHaveCount(1);
  });
  await etape("Visibilité IA chargée : titre une seule fois, question sur le domaine et export conservés", async () => {
    await page.goto(`/seo/${site.id}/visibilite-ia`);
    await expect(page.getByText("peuvent être inexactes", { exact: false })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Visibilité IA", exact: true })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Visibilité IA", level: 1, exact: true })).toBeVisible();
    await expect(page.getByText(`citent-ils ${site.domain} quand on leur pose vos questions`, { exact: false })).toBeVisible();
    await expect(page.getByRole("main").getByText("Exporter en CSV")).toBeVisible();
  });
});

/** Menu principal (barre latérale, visible sur ordinateur ; la barre du bas porte le même nom sur téléphone). */
const MENU_PRINCIPAL: Array<{ libelle: string; href: string; motif: string }> = [
  { libelle: "Accueil", href: "/", motif: "/" },
  { libelle: "Boîte globale", href: "/inbox", motif: "/inbox" },
  { libelle: "Projets", href: "/projects", motif: "/projects" },
  { libelle: "Sessions Claude", href: "/sessions", motif: "/sessions" },
  { libelle: "SEO", href: "/seo", motif: "/seo" },
  { libelle: "YouTube", href: "/youtube", motif: "/youtube" },
  { libelle: "CRM", href: "/crm", motif: "/crm" },
  { libelle: "Événements", href: "/events", motif: "/events" },
  { libelle: "Alertes", href: "/alerts", motif: "/alerts" },
  { libelle: "Comptes", href: "/accounts", motif: "/accounts" },
];

const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("navigation : chaque lien du menu principal mène à sa page et devient le lien actif", async ({ page }) => {
  const menu = page.locator('nav[aria-label="Navigation principale"]:visible');
  await etape("le menu principal liste les dix entrées", async () => {
    await page.goto("/inbox");
    await expect(menu).toHaveCount(1);
    await expect(menu.getByRole("link")).toHaveText(MENU_PRINCIPAL.map((m) => new RegExp(`^\\s*${echapper(m.libelle)}`)));
  });
  for (const m of MENU_PRINCIPAL) {
    await etape(`clic sur « ${m.libelle} » depuis ${m.href === "/" ? "la boîte globale" : "l'accueil"}`, async () => {
      // « Accueil » est testé depuis une autre page : depuis l'accueil, le clic ne changerait rien.
      await page.goto(m.href === "/" ? "/inbox" : "/");
      await menu.getByRole("link", { name: new RegExp(`^${echapper(m.libelle)}`) }).click();
      await expect(page).toHaveURL(new RegExp(`${echapper(m.href === "/" ? "" : m.href)}/?$`));
      await expect(page.getByRole("heading", { level: 1, name: h1De(m.motif) })).toBeVisible();
      await expect(page.locator("h1:visible")).toHaveCount(1);
      await expect(menu.locator('[aria-current="page"]'), "un seul lien actif").toHaveCount(1);
      await expect(menu.locator('[aria-current="page"]')).toHaveAttribute("href", m.href);
    });
  }
});

test("navigation : chaque entrée du menu d'un site SEO mène à sa page et devient l'entrée active", async ({ page, request }) => {
  const site = await etape("création d'un site par l'API", () => creerSite(request));
  // Entrées de src/components/seo/shell/nav-items.ts (libellé → motif de route, pour le h1 attendu).
  const entrees: Array<{ libelle: string; suffixe: string; motif: string }> = [
    { libelle: "Superviseur", suffixe: "/seo/superviseur", motif: "/seo/superviseur" },
    { libelle: "Projets", suffixe: "/seo", motif: "/seo" },
    { libelle: "Dossiers", suffixe: "/seo/dossiers", motif: "/seo/dossiers" },
    { libelle: "Journal de l'autopilote", suffixe: "/seo/autopilote", motif: "/seo/autopilote" },
    { libelle: "Réglages de l'autopilote", suffixe: "/seo/autopilote/reglages", motif: "/seo/autopilote/reglages" },
    { libelle: "Vue d'ensemble", suffixe: `/seo/${site.id}`, motif: "/seo/[siteId]" },
    { libelle: "Search Console", suffixe: `/seo/${site.id}/search-console`, motif: "/seo/[siteId]/search-console" },
    { libelle: "Trafic organique", suffixe: `/seo/${site.id}/trafic`, motif: "/seo/[siteId]/trafic" },
    { libelle: "Positions", suffixe: `/seo/${site.id}/positions`, motif: "/seo/[siteId]/positions" },
    { libelle: "Concurrents", suffixe: `/seo/${site.id}/concurrents`, motif: "/seo/[siteId]/concurrents" },
    { libelle: "Agent SEO", suffixe: `/seo/${site.id}/agent`, motif: "/seo/[siteId]/agent" },
    { libelle: "Audit", suffixe: `/seo/${site.id}/audit`, motif: "/seo/[siteId]/audit" },
    { libelle: "Mots-clés", suffixe: `/seo/${site.id}/mots-cles`, motif: "/seo/[siteId]/mots-cles" },
    { libelle: "Rédaction", suffixe: `/seo/${site.id}/redaction`, motif: "/seo/[siteId]/redaction" },
    { libelle: "Backlinks", suffixe: `/seo/${site.id}/backlinks`, motif: "/seo/[siteId]/backlinks" },
    { libelle: "Visibilité IA", suffixe: `/seo/${site.id}/visibilite-ia`, motif: "/seo/[siteId]/visibilite-ia" },
    { libelle: "Originalité", suffixe: `/seo/${site.id}/originalite`, motif: "/seo/[siteId]/originalite" },
    { libelle: "Alertes", suffixe: `/seo/${site.id}/alertes`, motif: "/seo/[siteId]/alertes" },
    { libelle: "Actions", suffixe: `/seo/${site.id}/actions`, motif: "/seo/[siteId]/actions" },
    { libelle: "Rapports", suffixe: `/seo/${site.id}/rapports`, motif: "/seo/[siteId]/rapports" },
    { libelle: "Autopilote", suffixe: `/seo/${site.id}/autopilote`, motif: "/seo/[siteId]/autopilote" },
    { libelle: "Paramètres", suffixe: `/seo/${site.id}/parametres`, motif: "/seo/[siteId]/parametres" },
  ];
  const menu = page.getByRole("navigation", { name: "Navigation SEO", exact: true });
  await etape("le menu du site liste toutes les entrées de nav-items.ts", async () => {
    await page.goto(`/seo/${site.id}`);
    await expect(menu.getByRole("link")).toHaveText(entrees.map((e) => new RegExp(`^\\s*${echapper(e.libelle)}\\s*$`)));
  });
  for (const e of entrees) {
    await etape(`clic sur « ${e.libelle} »`, async () => {
      // Départ depuis une autre page du site, pour que chaque clic soit une vraie navigation.
      // On attend la fin des chargements de la page de départ : Paramètres lance 8 appels d'API en parallèle (WordPress,
      // autopilote, audit, branding…) ; sous charge, en next dev, chacun prend 5 à 17 s et la requête de navigation
      // (/seo…?_rsc) restait en file derrière eux (6 connexions par hôte dans Chromium), au-delà des 20 s de `expect`.
      await page.goto(e.libelle === "Paramètres" ? `/seo/${site.id}` : `/seo/${site.id}/parametres`, { waitUntil: "networkidle" });
      await menu.getByRole("link", { name: e.libelle, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${echapper(e.suffixe)}(/[a-z-]+)?$`));
      await expect(page.getByRole("heading", { level: 1, name: h1De(e.motif) })).toBeVisible();
      await expect(page.locator("h1:visible")).toHaveCount(1);
      const actif = menu.locator('[aria-current="page"]');
      await expect(actif, "une seule entrée active").toHaveCount(1);
      await expect(actif).toHaveText(new RegExp(`^\\s*${echapper(e.libelle)}\\s*$`));
    });
  }
});

test("pages introuvables : message clair, lien de retour, jamais de 500", async ({ page, request }) => {
  const site = await etape("création d'un site par l'API", () => creerSite(request));
  await etape("/seo/inexistant : site introuvable, retour aux projets", async () => {
    const retour = await verifierIntrouvable(page, "/seo/inexistant", { message: /Ce site est introuvable/, retour: /Voir les projets/ });
    await retour.click();
    await expect(page).toHaveURL(/\/seo$/);
    await expect(page.getByRole("heading", { level: 1, name: h1De("/seo") })).toBeVisible();
  });
  await etape("/seo/inexistant/audit : sous-page d'un site inconnu", () =>
    verifierIntrouvable(page, "/seo/inexistant/audit", { message: /Ce site est introuvable/, retour: /Voir les projets/ }),
  );
  await etape("/projects/inexistant : projet introuvable, retour aux projets", async () => {
    const retour = await verifierIntrouvable(page, "/projects/inexistant", { message: /Projet introuvable/, retour: /Retour aux projets/ });
    await retour.click();
    await expect(page).toHaveURL(/\/projects$/);
  });
  await etape("/runs/inexistant : run introuvable", () => verifierIntrouvable(page, "/runs/inexistant", { message: /Run introuvable/, retour: /Retour aux projets/ }));
  await etape("/sessions/inexistant : session introuvable", () => verifierIntrouvable(page, "/sessions/inexistant", { message: /Session introuvable/, retour: /Retour aux sessions/ }));
  await etape("/crm/contacts/inexistant : prospect introuvable", () =>
    verifierIntrouvable(page, "/crm/contacts/inexistant", { message: /prospect est introuvable/, h1: /^Prospect introuvable$/, retour: /Retour aux prospects/ }),
  );
  await etape("/events/inexistant : événement introuvable", () =>
    verifierIntrouvable(page, "/events/inexistant", { message: /événement est introuvable/, h1: /^Événement introuvable$/, retour: /Retour aux événements/ }),
  );
  await etape("/youtube/inexistant : chaîne introuvable", () => verifierIntrouvable(page, "/youtube/inexistant", { message: /Chaîne introuvable/, retour: /YouTube/ }));
  await etape("/youtube/videos/inexistant : vidéo introuvable", () => verifierIntrouvable(page, "/youtube/videos/inexistant", { message: /Vidéo introuvable/, retour: /YouTube/ }));
  await etape("/rsvp/<jeton inconnu> : lien d'invitation introuvable (page publique, sans menu)", async () => {
    const res = await page.goto("/rsvp/jeton-inconnu");
    expect(res!.status()).toBeLessThan(500);
    // Page publique (invité, sans menu ni lien vers le dashboard) : pas de lien de retour, mais un titre et une consigne.
    const alerte = page.getByRole("main").getByRole("alert");
    await expect(alerte.getByRole("heading", { level: 1, name: /^Ce lien ne fonctionne pas$/ })).toBeVisible();
    await expect(alerte).toContainText("contactez la personne qui vous a invité(e)");
    await expect(page.locator("h1:visible")).toHaveCount(1);
    await expect(page.getByRole("main")).toHaveCount(1);
    expect(await page.getByRole("main").innerText()).not.toMatch(ERREUR_BRUTE);
  });
  await etape("/seo/<site>/redaction/inexistant : document introuvable, retour à la rédaction du site", async () => {
    const retour = await verifierIntrouvable(page, `/seo/${site.id}/redaction/inexistant`, { message: /Ce document est introuvable/, h1: /^Rédaction$/, retour: /Retour à la rédaction/ });
    await retour.click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/redaction$`));
  });
  await etape("/seo/<site>/rapports/inexistant : rapport introuvable, retour aux rapports du site", async () => {
    const retour = await verifierIntrouvable(page, `/seo/${site.id}/rapports/inexistant`, { message: /introuvable/i, h1: /^Rapports$/, retour: /Tous les rapports/ });
    await retour.click();
    await expect(page).toHaveURL(new RegExp(`/seo/${site.id}/rapports$`));
  });
  await etape("une adresse qui n'existe pas du tout : 404 de Next, un seul h1", async () => {
    const res = await page.goto("/page-qui-n-existe-pas");
    expect(res!.status()).toBe(404);
    await expect(page.locator("h1:visible")).toHaveCount(1);
  });
});

test("pages : redirections et accès (anciens liens, connexion, 2FA)", async ({ page }) => {
  // Chaque étape attend l'URL d'arrivée PUIS le h1 de la page d'arrivée (table ROUTES) : le socle commun n'est contrôlé
  // qu'une fois la redirection terminée, jamais sur une page en cours de départ.
  await etape("/sites redirige vers /seo", () => verifierPage(page, "/sites", { urlFinale: /\/seo$/, h1: h1De("/sites") }));
  await etape("/sites/[id] d'un site Umami inconnu redirige vers /seo", () =>
    verifierPage(page, "/sites/umami-inconnu", { urlFinale: /\/seo$/, h1: h1De("/sites/[id]") }),
  );
  // Sans DASHBOARD_PASSWORD (dev local), il n'y a rien à saisir : /login renvoie à l'accueil.
  await etape("/login sans mot de passe configuré redirige vers l'accueil", () => verifierPage(page, "/login", { urlFinale: /\/$/, h1: h1De("/login") }));
  // Sans DASHBOARD_PASSWORD, /setup/2fa est servie (200) puis son script reçoit 401 de /api/auth/2fa/begin et part vers
  // /login, qui renvoie à l'accueil : on vérifie l'arrivée finale (contrôler la page pendant son départ était instable).
  await etape("/setup/2fa sans mot de passe configuré renvoie à l'accueil (via /login)", () =>
    verifierPage(page, "/setup/2fa", { urlFinale: /\/$/, h1: h1De("/setup/2fa") }),
  );
});
