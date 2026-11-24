import type { APIRequestContext, BrowserContext, Locator, Page, Response } from "@playwright/test";
import { attendreToast, etape, expect, test, uniq } from "../e2e/support";
import { SESSION_COOKIE, sessionSecret, signSession } from "../src/lib/session";
import { codeTotp, decoderBase32, pasCourant, verifierVecteurRfc } from "./totp";

// Connexion par mot de passe + double authentification (TOTP), de bout en bout, sur un dashboard PROTÉGÉ
// (config playwright.auth.config.ts : DASHBOARD_PASSWORD de test aléatoire, AUTH_2FA actif, base vierge).
//
// Les tests s'enchaînent dans l'ordre (mode série) : l'enrôlement du test 3 sert aux suivants.
// Chaque test a son propre navigateur (contexte vierge) : il se reconnecte comme un vrai utilisateur.
// Limitation des essais (test 7, en dernier) : verrou par adresse IP, isolé grâce à l'en-tête x-real-ip (celui que
// pose nginx en production) ; les compteurs sont en mémoire et le serveur est relancé à chaque exécution.

test.describe.configure({ mode: "serial" });

const MOT_DE_PASSE = process.env.E2E_AUTH_PASSWORD ?? "";
const PIEGE_HOTE = "exemple.malveillant";

/** État partagé entre les tests de la série (même processus de test). */
const etat = {
  cle: Buffer.alloc(0) as Buffer,
  dernierPas: -1, // dernier pas TOTP accepté par le serveur (un code ne sert qu'une fois)
  codesSecours: [] as string[],
  cookieEnrolement: "", // session « mot de passe seul » d'avant l'activation (rejouée au test 6)
};

// ── Aides ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Saisit une valeur secrète comme le ferait un gestionnaire de mots de passe : `fill()` afficherait la valeur dans le
 * titre de l'étape du rapport. On passe par le « setter » natif + événement input (ce que React écoute).
 */
async function saisirSecret(champ: Locator, valeur: string) {
  await champ.click();
  await champ.evaluate((el, v) => {
    const input = el as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, valeur);
}

const champMotDePasse = (page: Page) => page.getByLabel("Mot de passe", { exact: true });
const champCode = (page: Page) => page.getByLabel("Code de l'application d'authentification");
const alerte = (page: Page, texte: string | RegExp) => page.getByRole("alert").filter({ hasText: texte });
const reponseConnexion = (page: Page) => page.waitForResponse((r) => r.url().endsWith("/api/auth/login") && r.request().method() === "POST");

async function attendrePageConnexion(page: Page) {
  await expect(page.getByRole("heading", { name: "Mission Control", level: 1 })).toBeVisible();
  await expect(champMotDePasse(page)).toBeVisible();
}

/**
 * Saisit le mot de passe jusqu'à ce que le formulaire le prenne en compte (bouton « Continuer » actif) : juste après un
 * chargement complet, une saisie faite avant l'hydratation de React n'atteint pas l'état du formulaire (`next dev` est lent).
 * `secret` : saisie masquée au rapport (vrai mot de passe) ; sinon `fill()` (faux mots de passe, lisibles au rapport).
 */
async function remplirMotDePasse(page: Page, valeur: string, secret = true) {
  const champ = champMotDePasse(page);
  const bouton = page.getByRole("button", { name: "Continuer" });
  await expect(async () => {
    // On vide d'abord : si React a hydraté APRÈS une première saisie, il a mémorisé cette valeur comme « déjà connue »
    // et ressaisir la même ne déclencherait aucun onChange.
    if (secret) {
      await saisirSecret(champ, "");
      await saisirSecret(champ, valeur);
    } else {
      await champ.fill("");
      await champ.fill(valeur);
    }
    await expect(bouton).toBeEnabled({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

/** Mot de passe → « Continuer » : la double authentification étant active, le champ du code apparaît. */
async function motDePasseEtContinuer(page: Page) {
  await remplirMotDePasse(page, MOT_DE_PASSE);
  const rep = reponseConnexion(page);
  await page.getByRole("button", { name: "Continuer" }).click();
  expect((await rep).status()).toBe(200);
  await expect(champCode(page)).toBeVisible();
}

/** Saisit le second facteur (code à 6 chiffres ou code de secours) et renvoie la réponse de l'API. */
async function secondFacteur(page: Page, code: string): Promise<Response> {
  await champCode(page).fill(code);
  const rep = reponseConnexion(page);
  await page.getByRole("button", { name: "Se connecter" }).click();
  return rep;
}

/** Prochain code à 6 chiffres accepté : pas courant, ou le suivant si le courant a déjà servi (tolérance ±1 pas du serveur). */
async function prochainCodeTotp(): Promise<string> {
  const pas = Math.max(pasCourant(), etat.dernierPas + 1);
  // Au-delà de « courant + 1 », le serveur refuserait : on attend l'horloge (au plus un pas de 30 s).
  await expect.poll(() => pasCourant(), { timeout: 65_000, intervals: [500] }).toBeGreaterThanOrEqual(pas - 1);
  etat.dernierPas = pas;
  return codeTotp(etat.cle, pas);
}

function codeSecours(): string {
  const c = etat.codesSecours.shift();
  if (!c) throw new Error("plus de code de secours disponible pour le test");
  return c;
}

async function cookieSession(context: BrowserContext) {
  return (await context.cookies()).find((c) => c.name === SESSION_COOKIE);
}

/** GET sans suivre la redirection : renvoie la destination (chemin + requête), après avoir vérifié 307, même origine, no-store. */
async function destination(req: APIRequestContext, baseURL: string, chemin: string): Promise<string> {
  const r = await req.get(chemin, { maxRedirects: 0 });
  expect(r.status(), `GET ${chemin} doit rediriger`).toBe(307);
  expect(r.headers()["cache-control"] ?? "", `GET ${chemin} : redirection non mise en cache`).toContain("no-store");
  const location = r.headers()["location"] ?? "";
  expect(location, `GET ${chemin} : en-tête Location`).not.toBe("");
  const u = new URL(location, baseURL); // Next peut l'émettre relatif à l'hôte demandé
  expect(u.origin, `GET ${chemin} : redirection interne`).toBe(new URL(baseURL).origin);
  return u.pathname + u.search;
}

async function attendre401(req: APIRequestContext, methode: "GET" | "POST", chemin: string) {
  const r = methode === "GET" ? await req.get(chemin) : await req.post(chemin, { data: {} });
  expect(r.status(), `${methode} ${chemin}`).toBe(401);
  expect(r.headers()["content-type"]).toContain("application/json");
  return (await r.json()) as { error?: string };
}

async function seDeconnecter(page: Page) {
  // Un clic avant l'hydratation de la page (chargement complet juste avant) reste sans effet : on reclique tant que
  // la déconnexion n'a pas eu lieu (aucune attente fixe).
  await expect(async () => {
    if (!/\/login$/.test(page.url())) await page.getByRole("button", { name: "Se déconnecter" }).click({ timeout: 2_000 });
    await expect(page).toHaveURL(/\/login$/, { timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await attendrePageConnexion(page);
  expect(await cookieSession(page.context()), "cookie de session effacé").toBeUndefined();
}

/** Toute requête vers le site « malveillant » est interceptée (aucune sortie vers Internet) et comptée. */
async function pieger(context: BrowserContext): Promise<string[]> {
  const vus: string[] = [];
  // Filtre sur l'HÔTE (pas sur l'URL entière : « /login?next=https://exemple.malveillant » doit, lui, passer).
  await context.route((url) => url.hostname === PIEGE_HOTE || url.hostname.endsWith(`.${PIEGE_HOTE}`), async (route) => {
    vus.push(route.request().url());
    await route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: "<h1>Site piège</h1>" });
  });
  return vus;
}

test.beforeAll(() => {
  expect(MOT_DE_PASSE, "E2E_AUTH_PASSWORD doit être fourni par playwright.auth.config.ts").not.toBe("");
  expect(verifierVecteurRfc(), "calcul TOTP du test conforme à la RFC 6238").toBe(true);
});

// ── 1. Sans session ─────────────────────────────────────────────────────────────────────────────────────

test("1. sans session : pages redirigées vers la connexion, API en 401, ressources publiques accessibles", async ({ page, request, baseURL }) => {
  await etape("chaque page protégée redirige vers /login en mémorisant l'adresse demandée", async () => {
    expect(await destination(request, baseURL!, "/")).toBe("/login");
    for (const chemin of ["/seo", "/inbox", "/sessions", "/accounts", "/seo/nouveau?onglet=import", "/setup/2fa"]) {
      expect(await destination(request, baseURL!, chemin)).toBe(`/login?next=${encodeURIComponent(chemin)}`);
    }
  });

  await etape("dans le navigateur : /inbox?filtre=non-lus mène au formulaire de connexion, champ prêt à la saisie", async () => {
    await page.goto("/inbox?filtre=non-lus");
    await expect(page).toHaveURL(`${baseURL}/login?next=${encodeURIComponent("/inbox?filtre=non-lus")}`);
    await attendrePageConnexion(page);
    await expect(page.getByText("Connecte-toi pour accéder à ton tableau de bord.")).toBeVisible();
    await expect(champMotDePasse(page)).toBeFocused();
    await expect(page.getByRole("navigation", { name: "Navigation principale" })).toHaveCount(0); // pas de menu du dashboard
  });

  await etape("les API répondent 401 en JSON (pas de redirection, pas de données)", async () => {
    expect(await attendre401(request, "GET", "/api/seo/sites")).toEqual({ error: "Non authentifié." });
    expect(await attendre401(request, "POST", "/api/seo/sites")).toEqual({ error: "Non authentifié." });
    expect(await attendre401(request, "GET", "/api/stats")).toEqual({ error: "Non authentifié." });
  });

  await etape("l'API d'authentification est joignable mais l'enrôlement exige une connexion", async () => {
    expect((await attendre401(request, "POST", "/api/auth/2fa/begin")).error).toBe("Connecte-toi d'abord.");
    expect((await attendre401(request, "POST", "/api/auth/2fa/confirm")).error).toBe("Connecte-toi d'abord.");
  });

  await etape("manifeste et icônes de l'appli restent publics", async () => {
    const manifeste = await request.get("/manifest.webmanifest");
    expect(manifeste.status()).toBe(200);
    expect(((await manifeste.json()) as { icons?: unknown[] }).icons?.length).toBeGreaterThan(0);
    for (const icone of ["/pwa-icon/192", "/pwa-icon/512?maskable=1"]) {
      const r = await request.get(icone);
      expect(r.status(), icone).toBe(200);
      expect(r.headers()["content-type"]).toContain("image/png");
    }
  });
});

// ── 2. Erreurs de saisie ────────────────────────────────────────────────────────────────────────────────

test("2. connexion refusée : champ vide, mauvais mot de passe", async ({ page, request }) => {
  await page.goto("/login");
  await attendrePageConnexion(page);

  await etape("champ vide : le bouton « Continuer » reste inactif, l'API refuse avec un message clair", async () => {
    await expect(page.getByRole("button", { name: "Continuer" })).toBeDisabled();
    const r = await request.post("/api/auth/login", { data: { password: "" } });
    expect(r.status()).toBe(400);
    expect(((await r.json()) as { error: string }).error).toBe("Saisis le mot de passe.");
    const invalide = await request.post("/api/auth/login", { headers: { "content-type": "application/json" }, data: "{pas du json" });
    expect(invalide.status()).toBe(400);
  });

  await etape("mauvais mot de passe : message clair, aucune session, pas de champ de code", async () => {
    await remplirMotDePasse(page, "mauvais-mot-de-passe", false);
    const rep = reponseConnexion(page);
    await page.getByRole("button", { name: "Continuer" }).click();
    expect((await rep).status()).toBe(401);
    await expect(alerte(page, "Identifiants invalides.")).toBeVisible();
    await expect(champCode(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/login$/);
    expect(await cookieSession(page.context())).toBeUndefined();
  });
});

// ── 3 à 5. Première connexion, enrôlement, session limitée, déconnexion ───────────────────────────────────

test("3. première connexion : enrôlement réel de la double authentification, codes de secours, déconnexion", async ({ page, baseURL }) => {
  const context = page.context();
  // Presse-papiers simulé : « Copier les codes » est vérifié sans toucher au presse-papiers du poste.
  await page.addInitScript(() => {
    const w = window as unknown as { __copies: string[] };
    w.__copies = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void w.__copies.push(t) } });
  });
  const debuts: Response[] = [];
  page.on("response", (r) => {
    if (r.url().endsWith("/api/auth/2fa/begin")) debuts.push(r);
  });

  await etape("le bon mot de passe, la première fois, mène à l'enrôlement (pas encore au dashboard)", async () => {
    await page.goto("/seo");
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Fseo`);
    await remplirMotDePasse(page, MOT_DE_PASSE);
    const rep = reponseConnexion(page);
    await page.getByRole("button", { name: "Continuer" }).click();
    expect((await rep).status()).toBe(200); // corps illisible ici : la page navigue aussitôt
    await expect(page).toHaveURL(/\/setup\/2fa(\?|$)/);
    await expect(page.getByRole("heading", { name: "Protège ton accès", level: 1 })).toBeVisible();
    await expect(page.getByRole("img", { name: "QR code à scanner avec ton application d'authentification", exact: true })).toBeVisible();
  });

  await etape("la session « mot de passe seul » est courte (15 min), HttpOnly et SameSite=Lax", async () => {
    const c = await cookieSession(context);
    expect(c, "cookie de session posé").toBeDefined();
    expect(c!.httpOnly).toBe(true);
    expect(c!.sameSite).toBe("Lax");
    expect(c!.expires * 1000 - Date.now()).toBeGreaterThan(13 * 60_000);
    expect(c!.expires * 1000 - Date.now()).toBeLessThanOrEqual(15 * 60_000 + 5_000);
    etat.cookieEnrolement = c!.value;
  });

  await etape("avec cette session, seul l'enrôlement est accessible : le reste redirige vers /setup/2fa, les API sont en 401", async () => {
    for (const chemin of ["/", "/seo", "/inbox", "/accounts"]) expect(await destination(context.request, baseURL!, chemin)).toBe("/setup/2fa");
    expect((await context.request.get("/setup/2fa", { maxRedirects: 0 })).status()).toBe(200);
    await attendre401(context.request, "GET", "/api/seo/sites");
    await attendre401(context.request, "GET", "/api/stats");
  });

  const secret = await etape("la clé affichée correspond au lien otpauth:// du QR code (un seul secret généré)", async () => {
    const zoneCle = page.locator("p").filter({ hasText: "Impossible de scanner ? Saisis cette clé à la main" }).locator("code");
    await expect(zoneCle).toHaveText(/^[A-Z2-7]{4}( [A-Z2-7]{1,4})+$/);
    const affiche = (await zoneCle.innerText()).replace(/\s/g, "");
    expect(affiche).toHaveLength(32);
    expect(debuts, "un seul démarrage d'enrôlement").toHaveLength(1);
    expect(debuts[0].status()).toBe(200);
    const { uri } = (await debuts[0].json()) as { uri: string };
    const lien = new URL(uri);
    expect(lien.protocol).toBe("otpauth:");
    expect(lien.searchParams.get("secret")).toBe(affiche);
    expect(lien.searchParams.get("algorithm")).toBe("SHA1");
    expect(lien.searchParams.get("digits")).toBe("6");
    expect(lien.searchParams.get("period")).toBe("30");
    expect(lien.searchParams.get("issuer")).toBe("Mission Control");
    return affiche;
  });
  etat.cle = decoderBase32(secret);

  const champ = page.getByLabel("Code à 6 chiffres");
  const activer = page.getByRole("button", { name: "Activer la double authentification" });

  await etape("saisie du code : seuls les chiffres sont gardés, bouton actif à 6 chiffres seulement", async () => {
    await champ.fill("12a34");
    await expect(champ).toHaveValue("1234");
    await expect(activer).toBeDisabled();
  });

  await etape("code faux : message clair, champ vidé, double authentification toujours inactive", async () => {
    const pas = pasCourant();
    const valides = new Set([pas - 1, pas, pas + 1, pas + 2].map((p) => codeTotp(etat.cle, p)));
    let faux = (Number(codeTotp(etat.cle, pas)) + 500_001) % 1_000_000;
    while (valides.has(String(faux).padStart(6, "0"))) faux = (faux + 1) % 1_000_000;
    await champ.fill(String(faux).padStart(6, "0"));
    await activer.click();
    await expect(alerte(page, "Code incorrect. Vérifie l'heure de ton téléphone et réessaie avec le code actuel.")).toBeVisible();
    await expect(champ).toHaveValue("");
    expect(await destination(context.request, baseURL!, "/seo")).toBe("/setup/2fa");
  });

  await etape("bon code (calculé comme le ferait le téléphone) : activation et codes de secours affichés une fois", async () => {
    await champ.fill(await prochainCodeTotp());
    await activer.click();
    await expect(page.getByText("Double authentification activée")).toBeVisible();
    const liste = page.getByRole("list", { name: "Codes de secours" }).getByRole("listitem");
    await expect(liste).toHaveCount(8);
    const codes = await liste.allInnerTexts();
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(new Set(codes).size).toBe(8);
    etat.codesSecours = codes;
  });

  await etape("la session devient complète (30 jours)", async () => {
    const c = await cookieSession(context);
    expect(c!.httpOnly).toBe(true);
    expect(c!.expires * 1000 - Date.now()).toBeGreaterThan(29 * 24 * 3600_000);
    expect(c!.value).not.toBe(etat.cookieEnrolement);
  });

  await etape("« Copier les codes » copie les 8 codes ; « Ouvrir le dashboard » exige la case « enregistrés »", async () => {
    await page.getByRole("button", { name: "Copier les codes" }).click();
    await expect(page.getByRole("button", { name: "Copiés" })).toBeVisible();
    await attendreToast(page, "Codes de secours copiés"); // confirmation ajoutée par master
    expect(await page.evaluate(() => (window as unknown as { __copies: string[] }).__copies)).toEqual([etat.codesSecours.join("\n")]);
    const ouvrir = page.getByRole("button", { name: "Ouvrir le dashboard" });
    await expect(ouvrir).toBeDisabled();
    await page.getByLabel("J'ai enregistré ces codes en lieu sûr.").check();
    await ouvrir.click();
  });

  await etape("accès au dashboard, sur la page demandée au départ (/seo)", async () => {
    await expect(page).toHaveURL(`${baseURL}/seo`);
    await expect(page.getByRole("heading", { name: "Projets", level: 1 })).toBeVisible();
    expect((await context.request.get("/api/seo/sites")).status()).toBe(200);
  });

  await etape("5. déconnexion : retour à /login, les pages et les API sont de nouveau fermées", async () => {
    await seDeconnecter(page);
    expect(await destination(context.request, baseURL!, "/inbox")).toBe(`/login?next=${encodeURIComponent("/inbox")}`);
    await attendre401(context.request, "GET", "/api/seo/sites");
  });

  await etape("« Précédent » après la déconnexion ne réaffiche pas la page protégée", async () => {
    await page.goBack();
    await expect(page).toHaveURL(/\/login\?next=%2Fseo$/);
    await attendrePageConnexion(page);
  });
});

// ── 6. Reconnexion ──────────────────────────────────────────────────────────────────────────────────────

test("6. reconnexion : mot de passe + code, retour à la page demandée, code à usage unique, pas de redirection ouverte", async ({ page, baseURL }) => {
  const context = page.context();
  const piege = await pieger(context);

  await etape("le mot de passe seul n'ouvre plus rien : le code est demandé, aucun cookie", async () => {
    await page.goto("/seo?vue=e2e");
    await expect(page).toHaveURL(`${baseURL}/login?next=${encodeURIComponent("/seo?vue=e2e")}`);
    await motDePasseEtContinuer(page);
    await expect(champMotDePasse(page)).not.toBeEditable();
    await expect(page.getByText("Code à 6 chiffres, ou un de tes codes de secours (xxxxx-xxxxx).")).toBeVisible();
    await expect(page.getByRole("button", { name: "Se connecter" })).toBeDisabled();
    expect(await cookieSession(context)).toBeUndefined();
  });

  await etape("code faux : message clair, champ vidé, toujours aucune session", async () => {
    const rep = await secondFacteur(page, "000000" === codeTotp(etat.cle, pasCourant()) ? "111111" : "000000");
    expect(rep.status()).toBe(401);
    await expect(alerte(page, "Identifiants invalides.")).toBeVisible();
    await expect(champCode(page)).toHaveValue("");
    expect(await cookieSession(context)).toBeUndefined();
  });

  const code = await prochainCodeTotp();
  await etape("bon code : connexion complète et retour sur /seo?vue=e2e", async () => {
    const rep = await secondFacteur(page, code);
    expect(rep.status()).toBe(200);
    await expect(page).toHaveURL(`${baseURL}/seo?vue=e2e`);
    await expect(page.getByRole("heading", { name: "Projets", level: 1 })).toBeVisible();
  });

  await etape("une session complète qui ouvre /setup/2fa est renvoyée au dashboard (déjà activée)", async () => {
    await page.goto("/setup/2fa");
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();
  });

  await etape("le même code à 6 chiffres ne sert pas deux fois (anti-rejeu)", async () => {
    await seDeconnecter(page);
    await motDePasseEtContinuer(page);
    const rep = await secondFacteur(page, code);
    expect(rep.status()).toBe(401);
    await expect(alerte(page, "Identifiants invalides.")).toBeVisible();
  });

  const secours = codeSecours();
  await etape("next externe (https://exemple.malveillant) ignoré : connexion par code de secours, arrivée sur /", async () => {
    await page.goto(`/login?next=${encodeURIComponent("https://exemple.malveillant/vol")}`);
    await motDePasseEtContinuer(page);
    expect((await secondFacteur(page, secours)).status()).toBe(200);
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();
  });

  await etape("un code de secours ne sert qu'une fois", async () => {
    await seDeconnecter(page);
    await motDePasseEtContinuer(page);
    const rep = await secondFacteur(page, secours);
    expect(rep.status()).toBe(401);
    await expect(alerte(page, "Identifiants invalides.")).toBeVisible();
  });

  await etape("next déguisé « /<tabulation>/exemple.malveillant » (lu « //exemple.malveillant » par le navigateur) ignoré", async () => {
    await page.goto(`/login?next=${encodeURIComponent("/\t/exemple.malveillant/vol")}`);
    await motDePasseEtContinuer(page);
    expect((await secondFacteur(page, codeSecours())).status()).toBe(200);
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();
  });

  expect(piege, "aucune navigation vers le site externe").toEqual([]);
});

// ── 8. CSRF ─────────────────────────────────────────────────────────────────────────────────────────────

test("8. CSRF : une écriture d'origine étrangère est refusée en 403, même connecté", async ({ page, baseURL }) => {
  const context = page.context();
  await page.goto("/login");
  await motDePasseEtContinuer(page);
  expect((await secondFacteur(page, codeSecours())).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();

  const domaine = `${uniq("csrf")}.example.com`;
  const corps = { name: `Site ${domaine}`, domain: domaine, scope: "DOMAIN", scopeValue: null, country: "ci", language: "fr" };

  await etape("POST /api/seo/sites avec Origin étrangère ou « null » : 403, rien n'est créé", async () => {
    for (const origin of ["https://exemple.malveillant", "null"]) {
      const r = await context.request.post("/api/seo/sites", { headers: { origin }, data: corps });
      expect(r.status(), `Origin: ${origin}`).toBe(403);
      expect(await r.json()).toEqual({ error: "Origine non autorisée." });
    }
    const liste = await context.request.get("/api/seo/sites");
    expect(await liste.text()).not.toContain(domaine);
  });

  await etape("la déconnexion et la connexion d'origine étrangère sont refusées aussi (la session reste valide)", async () => {
    expect((await context.request.delete("/api/auth/login", { headers: { origin: "https://exemple.malveillant" } })).status()).toBe(403);
    expect((await context.request.post("/api/auth/login", { headers: { origin: "https://exemple.malveillant" }, data: {} })).status()).toBe(403);
    expect(await cookieSession(context)).toBeDefined();
    expect((await context.request.get("/api/seo/sites")).status()).toBe(200);
  });

  await etape("la même écriture depuis le dashboard lui-même (même origine) passe", async () => {
    const r = await context.request.post("/api/seo/sites", { headers: { origin: new URL(baseURL!).origin }, data: corps });
    expect(r.status()).toBe(201);
    await page.goto("/seo");
    await expect(page.getByText(domaine).first()).toBeVisible();
  });
});

// ── 9. Session expirée ou altérée ───────────────────────────────────────────────────────────────────────

test("9. session expirée, altérée ou périmée : retour propre à /login", async ({ page, baseURL }) => {
  const context = page.context();
  const base = new URL(baseURL!);
  const poser = (value: string) => context.addCookies([{ name: SESSION_COOKIE, value, domain: base.hostname, path: "/", httpOnly: true, sameSite: "Lax" }]);
  const cle = sessionSecret({ DASHBOARD_PASSWORD: MOT_DE_PASSE, ENCRYPTION_KEY: process.env.E2E_FAKE_ENCRYPTION_KEY });
  expect(cle, "clé de signature reconstituée depuis l'environnement de test").not.toBeNull();
  const maintenant = Math.floor(Date.now() / 1000);

  await etape("témoin : un jeton correctement signé et valide ouvre le dashboard (la clé du test est la bonne)", async () => {
    await poser(signSession({ iat: maintenant, exp: maintenant + 3600, mfa: true }, cle!));
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();
    // On quitte le dashboard avant de changer de cookie : aucune requête de la page (rafraîchissement auto) en vol pendant l'échange.
    await page.goto("about:blank");
    await context.clearCookies();
  });

  await etape("session complète expirée (bien signée) : retour à /login avec l'adresse demandée", async () => {
    await poser(signSession({ iat: maintenant - 31 * 24 * 3600, exp: maintenant - 60, mfa: true }, cle!));
    await page.goto("/inbox");
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Finbox`);
    await attendrePageConnexion(page);
    await attendre401(context.request, "GET", "/api/seo/sites");
  });

  await etape("session « mot de passe seul » expirée : /setup/2fa renvoie à /login", async () => {
    await poser(signSession({ iat: maintenant - 16 * 60, exp: maintenant - 60, mfa: false }, cle!));
    await page.goto("/setup/2fa");
    await expect(page).toHaveURL(`${baseURL}/login?next=${encodeURIComponent("/setup/2fa")}`);
    await attendrePageConnexion(page);
  });

  await etape("jeton altéré (« mfa » forcé à true sur une session d'enrôlement, signature d'origine) : refusé", async () => {
    const [v, charge, sig] = etat.cookieEnrolement.split(".");
    const modifiee = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(charge, "base64url").toString()), mfa: true })).toString("base64url");
    await poser(`${v}.${modifiee}.${sig}`);
    await page.goto("/seo");
    await expect(page).toHaveURL(`${baseURL}/login?next=%2Fseo`);
    await poser("n-importe-quoi");
    await page.goto("/");
    await expect(page).toHaveURL(`${baseURL}/login`);
    await attendrePageConnexion(page);
  });

  await etape("session d'enrôlement restée ouverte alors que la double authentification est activée : renvoi à /login, pas de boucle", async () => {
    await poser(etat.cookieEnrolement); // encore valide (15 min) mais d'avant l'activation
    await page.goto("/setup/2fa");
    await expect(page).toHaveURL(/\/login(\?|$)/);
    await attendrePageConnexion(page);
    expect(await cookieSession(context), "session d'enrôlement périmée effacée").toBeUndefined();
  });

  await etape("après tout ça, la connexion normale fonctionne", async () => {
    await page.goto("/login");
    await motDePasseEtContinuer(page);
    expect((await secondFacteur(page, codeSecours())).status()).toBe(200);
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();
  });
});

// ── 7. Limitation des essais (en dernier) ───────────────────────────────────────────────────────────────

test("7. limitation des essais : après 5 échecs, connexion suspendue pour cette adresse avec un message clair", async ({ browser, request, baseURL }) => {
  const IP = "203.0.113.77"; // adresse de documentation (RFC 5737), propre à ce test
  const context = await browser.newContext({ baseURL, locale: "fr-FR", extraHTTPHeaders: { "x-real-ip": IP } });
  const page = await context.newPage();
  const erreursPage: string[] = [];
  page.on("pageerror", (e) => erreursPage.push(e.message));
  try {
    await page.goto("/login");
    await attendrePageConnexion(page);

    await etape("5 mauvais mots de passe : « Identifiants invalides. » à chaque fois", async () => {
      for (let i = 1; i <= 5; i++) {
        await remplirMotDePasse(page, `faux-${i}`, false);
        const rep = reponseConnexion(page);
        await page.getByRole("button", { name: "Continuer" }).click();
        expect((await rep).status(), `essai ${i}`).toBe(401);
        await expect(alerte(page, "Identifiants invalides.")).toBeVisible();
      }
    });

    await etape("6e essai, même avec le BON mot de passe : refusé (429) avec un délai lisible, aucune session", async () => {
      await remplirMotDePasse(page, MOT_DE_PASSE);
      const rep = reponseConnexion(page);
      await page.getByRole("button", { name: "Continuer" }).click();
      expect((await rep).status()).toBe(429);
      await expect(alerte(page, "Trop d'essais. Réessaie dans 15 min.")).toBeVisible();
      await expect(champCode(page)).toHaveCount(0);
      expect(await cookieSession(context)).toBeUndefined();
    });

    await etape("l'API indique le délai (Retry-After) pour cette adresse", async () => {
      const r = await request.post("/api/auth/login", { headers: { "x-real-ip": IP }, data: { password: MOT_DE_PASSE } });
      expect(r.status()).toBe(429);
      const attente = Number(r.headers()["retry-after"]);
      expect(attente).toBeGreaterThan(14 * 60);
      expect(attente).toBeLessThanOrEqual(15 * 60);
    });

    await etape("une autre adresse n'est pas bloquée (le bon mot de passe demande le code)", async () => {
      const r = await request.post("/api/auth/login", { data: { password: MOT_DE_PASSE } });
      expect(r.status()).toBe(200);
      expect(await r.json()).toEqual({ ok: false, needCode: true });
    });
    expect(erreursPage).toEqual([]);
  } finally {
    await context.close();
  }
});
