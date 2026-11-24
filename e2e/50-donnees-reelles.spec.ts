import path from "node:path";
import Database from "better-sqlite3";
import type { Locator, Page } from "@playwright/test";
import { DB_FILE } from "./env.cjs";
import { attendreToast, creerSite, etape, EXCEPTIONS_CONSOLE, expect, test, uniq } from "./support";

// Parcours sur une COPIE de la vraie base (E2E_SOURCE_DB, copiée par e2e/prepare-db.cjs puis migrée) : lecture et
// actions réversibles, limitées à la copie. Règles de cette spec :
//  - aucune donnée réelle en dur : les valeurs attendues (nombres, identifiants, sujets) sont lues À L'EXÉCUTION dans la
//    copie e2e/.data/e2e.db, jamais dans la source ; les textes réels sont comparés par `memeTexte` (message d'échec neutre) ;
//  - aucune synchronisation, aucun test de connexion : la clé de chiffrement est factice, les identifiants des comptes
//    sont illisibles et l'application doit le dire proprement (pas de 500) ;
//  - aucune requête vers Internet depuis le navigateur : tout ce qui ne vise pas le serveur de test est bloqué et compté.
// Sans E2E_SOURCE_DB, toute la spec est ignorée (voir e2e/README.md, « Lancer sur une copie de la vraie base »).

const SOURCE = process.env.E2E_SOURCE_DB;

/** Lecture seule sur la COPIE (jamais sur la source). Ouvre et referme une connexion à chaque appel (WAL : lecture concurrente sûre). */
function lire<T>(sql: string, ...params: unknown[]): T[] {
  const db = new Database(DB_FILE, { readonly: true, fileMustExist: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}
const un = <T>(sql: string, ...params: unknown[]): T => lire<T>(sql, ...params)[0];
const nombre = (sql: string, ...params: unknown[]): number => Number(un<{ n: number | null }>(sql, ...params).n ?? 0);

/** Compare le texte d'un élément à une valeur réelle sans l'écrire dans le message d'échec ni dans le rapport. */
async function memeTexte(locator: Locator, attendu: string, quoi: string) {
  await expect.poll(async () => ((await locator.textContent()) ?? "").trim() === attendu.trim(), { message: `${quoi} : texte différent de la base` }).toBe(true);
}

const pluriel = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;

/** Bloque toute requête du navigateur qui ne vise pas le serveur de test ; renvoie la liste (hôtes) des tentatives. */
async function bloquerInternet(page: Page): Promise<string[]> {
  const tentatives: string[] = [];
  await page.context().route(
    (url) => !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && url.protocol !== "data:" && url.protocol !== "blob:",
    (route) => {
      tentatives.push(new URL(route.request().url()).hostname);
      return route.abort("blockedbyclient");
    },
  );
  return tentatives;
}

/** Requêtes vers des routes qui contacteraient un serveur mail ou Google : interdites dans cette spec. */
function surveillerConnexions(page: Page): string[] {
  const interdites: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (/^\/api\/accounts\/[^/]+\/(sync|test)$/.test(u.pathname) || /^\/api\/accounts\/(test|sync)/.test(u.pathname) || u.pathname.startsWith("/api/oauth")) {
      interdites.push(`${r.method()} ${u.pathname}`);
    }
  });
  return interdites;
}

// Comptes dans l'ordre de l'interface (createdAt croissant, comme /api/stats).
type CompteBase = { id: string; enabled: number; status: string; unreadCount: number };
const comptes = () => lire<CompteBase>(`select id, enabled, status, unreadCount from Account order by createdAt asc, id asc`);

/** Emails visibles dans la boîte globale (non archivés, compte actif) — même filtre que src/lib/email/queries.ts. */
const VISIBLES = `from Email e join Account a on a.id = e.accountId where e.isArchived = 0 and a.enabled = 1`;
/** Exclut les comptes de démonstration (`settings.demo`) : leur connecteur réussit sans réseau, le refus attendu ne viendrait pas. */
const HORS_DEMO = `and (case when json_valid(a.settings) then coalesce(json_extract(a.settings, '$.demo'), 0) else 0 end) = 0`;
/** Texte FIXE du refus pour identifiants illisibles (src/lib/email/credentials.ts) : jamais la cause technique brute. */
const REFUS_IDENTIFIANTS = /Identifiants de ce compte inutilisables ici : ils ne peuvent pas être déchiffrés avec la clé de ce serveur\. Reconnectez le compte depuis la page Comptes ; rien n'a été modifié\./;

test.describe("données réelles (copie de E2E_SOURCE_DB)", () => {
  test.skip(!SOURCE, "E2E_SOURCE_DB non défini : spec réservée à une copie de la vraie base (voir e2e/README.md, « Lancer sur une copie de la vraie base »).");

  // Messages console attendus à l'ouverture de VRAIS emails HTML : ils prouvent que les protections fonctionnent
  // (src/components/email/email-body.tsx). Tolérés seulement pendant cette spec, retirés ensuite.
  const TOLERES_EMAILS: RegExp[] = [
    // CSP de l'iframe : images distantes bloquées tant que l'utilisateur ne les autorise pas (pixels espions).
    /^Loading the image '[^']*' violates the following Content Security Policy directive: "img-src data:"\. The action has been blocked\.$/,
    // Iframe sandbox sans allow-scripts : Chromium refuse tout script dans le document du message (y compris l'outillage
    // Playwright injecté dans chaque cadre).
    /^Blocked script execution in 'about:srcdoc' because the document's frame is sandboxed and the 'allow-scripts' permission is not set\.$/,
  ];
  test.beforeAll(() => {
    EXCEPTIONS_CONSOLE.push(...TOLERES_EMAILS);
  });
  test.afterAll(() => {
    for (const r of TOLERES_EMAILS) {
      const i = EXCEPTIONS_CONSOLE.indexOf(r);
      if (i >= 0) EXCEPTIONS_CONSOLE.splice(i, 1);
    }
  });

  let internet: string[] = [];
  let connexions: string[] = [];
  test.beforeEach(async ({ page }) => {
    internet = await bloquerInternet(page);
    connexions = surveillerConnexions(page);
  });
  test.afterEach(() => {
    expect.soft(internet.length, "requêtes du navigateur vers Internet (bloquées)").toBe(0);
    expect.soft(connexions, "appels de synchronisation / test de connexion / OAuth").toEqual([]);
  });

  test("la base testée est une copie migrée, distincte de la source", async () => {
    expect(path.resolve(SOURCE as string)).not.toBe(path.resolve(DB_FILE));
    const enRetard = nombre(`select count(*) n from _prisma_migrations where finished_at is null or rolled_back_at is not null`);
    expect(enRetard, "migrations inachevées ou annulées sur la copie").toBe(0);
    expect(nombre(`select count(*) n from _prisma_migrations`)).toBeGreaterThan(0);
    expect(un<{ quick_check: string }>(`pragma quick_check`).quick_check).toBe("ok");
  });

  test("accueil : les chiffres du tableau de bord correspondent à la base", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Centre de pilotage", level: 1 })).toBeVisible();
    const statut = page.getByRole("region", { name: "Statut du système et des messages", exact: true });

    await etape("tuile « Emails non lus » : somme des non-lus des comptes actifs", async () => {
      const actifs = comptes().filter((c) => c.enabled);
      const nonLus = actifs.reduce((s, c) => s + c.unreadCount, 0);
      const lien = statut.locator('a[href="/inbox?status=unread"]');
      await expect(lien.locator("p").first()).toHaveText(String(nonLus));
      const urgents = nombre(`select count(*) n ${VISIBLES} and e.isRead = 0 and e.priority = 'URGENT'`);
      await expect(lien.locator("p").nth(1)).toHaveText(urgents > 0 ? pluriel(urgents, "urgent", "urgents") : `sur ${pluriel(actifs.length, "compte", "comptes")}`);
    });

    await etape("tuile « À traiter » : emails marqués « nécessite action »", async () => {
      const aTraiter = nombre(`select count(*) n ${VISIBLES} and e.workflow = 'NEEDS_ACTION'`);
      await expect(statut.locator('a[href="/inbox?status=needs_action"] p').first()).toHaveText(String(aTraiter));
    });

    await etape("tuile VPS : état du dernier battement de cœur", async () => {
      const hb = lire<{ status: string; source: string | null; receivedAt: string }>(`select status, source, receivedAt from SystemHeartbeat order by receivedAt desc limit 1`)[0];
      const LIBELLES: Record<string, string> = { ONLINE: "En ligne", BUSY: "Occupé", ERROR: "Erreur", OFFLINE: "Hors ligne", UNKNOWN: "Non configuré" };
      let etat = "UNKNOWN";
      if (hb) etat = hb.source !== "demo" && Date.now() - new Date(hb.receivedAt).getTime() > 5 * 60_000 ? "OFFLINE" : hb.status;
      const tuile = statut.locator(":scope > div").filter({ hasText: "VPS · OpenClaw" });
      await expect(tuile.locator("p").nth(1)).toContainText(LIBELLES[etat]);
    });

    await etape("tuile et panneau WhatsApp : nombre d'alertes et de messages", async () => {
      const alertes = nombre(`select count(*) n from WhatsAppMessage where isAlert = 1`);
      const messages = nombre(`select count(*) n from WhatsAppMessage`);
      const tuile = statut.locator(":scope > div").filter({ hasText: "Dernières alertes WhatsApp" });
      await expect(tuile.locator("li")).toHaveCount(Math.min(2, alertes));
      const panneau = page.locator("section").filter({ has: page.getByRole("heading", { name: "Alertes & échanges WhatsApp", level: 2 }) });
      await expect(panneau.locator("ul > li")).toHaveCount(Math.min(6, messages));
    });

    await etape("panneau OpenClaw : tâches récentes et compteur « en cours »", async () => {
      const taches = nombre(`select count(*) n from OpenClawTask`);
      const enCours = nombre(`select count(*) n from OpenClawTask where status in ('RUNNING', 'QUEUED')`);
      const panneau = page.locator("section").filter({ has: page.getByRole("heading", { name: "Actions OpenClaw & VPS", level: 2 }) });
      await expect(panneau.locator("ul > li")).toHaveCount(Math.min(8, taches));
      if (enCours > 0) await expect(panneau.getByText(`${enCours} en cours`, { exact: true })).toBeVisible();
    });

    await etape("panneau « Projets actifs » : 4 projets non terminés au plus", async () => {
      const actifs = nombre(`select count(*) n from Project where status != 'DONE'`);
      const panneau = page.locator("section").filter({ has: page.getByRole("heading", { name: "Projets actifs", level: 2 }) });
      await expect(panneau.locator("ul > li")).toHaveCount(Math.min(4, actifs));
    });
  });

  test("boîte globale : volume réel, défilement, recherche, filtre par compte, lecture, actions", async ({ page }) => {
    const total = nombre(`select count(*) n ${VISIBLES}`);
    test.skip(total === 0, "aucun email visible dans la base copiée");
    const liste = page.getByRole("region", { name: "Liste des emails" });
    const lignes = liste.locator("[data-email-id]");
    const fin = liste.getByText(/^\d+ messages?$/);
    const defiler = liste.locator(":scope > div").first();
    const idsAffiches = () => lignes.evaluateAll((els) => els.map((e) => e.getAttribute("data-email-id") ?? ""));

    await etape("première page : 40 messages au plus, compteur « Tous les comptes »", async () => {
      await page.goto("/inbox");
      await expect(lignes.first()).toBeVisible();
      await expect(lignes).toHaveCount(Math.min(40, total));
      const nonLus = comptes().filter((c) => c.enabled).reduce((s, c) => s + c.unreadCount, 0);
      const groupe = page.getByRole("group", { name: "Filtrer par compte" });
      await expect(groupe.getByRole("button").first()).toContainText(`Tous les comptes${nonLus}`);
      await expect(groupe.getByRole("button")).toHaveCount(1 + comptes().length);
    });

    await etape("défilement jusqu'au bout : tous les messages visibles sont chargés, dans l'ordre de la base", async () => {
      await expect(async () => {
        await defiler.evaluate((el) => el.scrollTo(0, el.scrollHeight));
        await expect(fin).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 120_000, intervals: [250, 500, 1_000] });
      await expect(fin).toHaveText(pluriel(total, "message", "messages"));
      await expect(lignes).toHaveCount(total);
      const attendus = lire<{ id: string }>(`select e.id ${VISIBLES} order by e.receivedAt desc, e.id desc`).map((r) => r.id);
      expect(await idsAffiches()).toEqual(attendus);
    });

    await etape("filtre par compte : seuls les messages de ce compte, chargés en entier", async () => {
      const ordre = comptes();
      const candidats = ordre
        .map((c, i) => ({ ...c, i, n: c.enabled ? nombre(`select count(*) n ${VISIBLES} and e.accountId = ?`, c.id) : 0 }))
        .filter((c) => c.n > 0)
        .sort((a, b) => a.n - b.n);
      test.skip(candidats.length === 0, "aucun compte actif avec des emails");
      const compte = candidats[0];
      const puce = page.getByRole("group", { name: "Filtrer par compte" }).getByRole("button").nth(compte.i + 1);
      await puce.click();
      await expect(puce).toHaveAttribute("aria-pressed", "true");
      const attendus = lire<{ id: string }>(`select e.id ${VISIBLES} and e.accountId = ? order by e.receivedAt desc, e.id desc`, compte.id).map((r) => r.id);
      if (attendus.length <= 40) {
        await expect(fin).toHaveText(pluriel(attendus.length, "message", "messages"));
        expect(await idsAffiches()).toEqual(attendus);
      } else {
        await expect(lignes).toHaveCount(40);
        expect(await idsAffiches()).toEqual(attendus.slice(0, 40));
      }
      await puce.click(); // second clic : retour à tous les comptes (pages déjà chargées conservées en cache)
      await expect(puce).toHaveAttribute("aria-pressed", "false");
      await expect.poll(() => lignes.count()).toBeGreaterThanOrEqual(Math.min(40, total));
    });

    await etape("recherche : un mot tiré de la base trouve exactement les messages attendus", async () => {
      // Mot ASCII (la comparaison LIKE de SQLite n'ignore la casse que pour l'ASCII), pris dans les sujets récents,
      // retenu s'il donne entre 1 et 40 résultats (une seule page, donc un compte exact affiché).
      const sujets = lire<{ subject: string }>(`select e.subject ${VISIBLES} order by e.receivedAt desc limit 200`);
      const compter = (mot: string) => {
        const m = `%${mot}%`;
        return nombre(`select count(*) n ${VISIBLES} and (e.subject like ? or e.fromAddress like ? or e.fromName like ? or e.snippet like ? or e.bodyText like ?)`, m, m, m, m, m);
      };
      let mot: string | null = null;
      let attendu = 0;
      for (const s of sujets) {
        for (const candidat of s.subject.split(/[^A-Za-z]+/).filter((w) => w.length >= 5)) {
          const n = compter(candidat);
          if (n >= 1 && n <= 40) {
            mot = candidat;
            attendu = n;
            break;
          }
        }
        if (mot) break;
      }
      test.skip(!mot, "aucun mot de recherche exploitable dans les sujets");
      const recherche = page.getByLabel("Rechercher dans les emails (raccourci : /)", { exact: true });
      await recherche.fill(mot as string);
      await expect(fin).toHaveText(pluriel(attendu, "message", "messages"));
      await expect(lignes).toHaveCount(attendu);
      await page.getByRole("button", { name: "Réinitialiser les filtres", exact: true }).click();
      await expect(recherche).toHaveValue("");
      await expect.poll(() => lignes.count()).toBeGreaterThanOrEqual(Math.min(40, total));
    });

    const lu = un<{ id: string; subject: string } | undefined>(`select e.id, e.subject ${VISIBLES} ${HORS_DEMO} and e.isRead = 1 order by e.receivedAt desc, e.id desc limit 1`);
    const lecture = page.getByRole("region", { name: "Lecture" });

    await etape("ouverture d'un message déjà lu : sujet affiché, rien n'est envoyé au serveur mail", async () => {
      test.skip(!lu, "aucun message lu hors comptes de démonstration dans la base");
      await liste.locator(`[data-email-id="${lu!.id}"] > button`).click();
      await memeTexte(lecture.getByRole("heading", { level: 2 }), lu!.subject, "sujet du message ouvert");
      await expect(lecture.getByRole("button", { name: "Marquer comme non lu" })).toBeVisible();
    });

    await etape("« marquer non lu » : refusé proprement (identifiants illisibles), rien ne change en base", async () => {
      test.skip(!lu, "aucun message lu hors comptes de démonstration dans la base");
      const avant = un<{ unreadCount: number }>(`select a.unreadCount from Email e join Account a on a.id = e.accountId where e.id = ?`, lu!.id).unreadCount;
      await lecture.getByRole("button", { name: "Marquer comme non lu" }).click();
      await attendreToast(page, REFUS_IDENTIFIANTS);
      await expect(lecture.getByRole("button", { name: "Marquer comme non lu" })).toBeVisible();
      expect(nombre(`select isRead n from Email where id = ?`, lu!.id)).toBe(1);
      expect(un<{ unreadCount: number }>(`select a.unreadCount from Email e join Account a on a.id = e.accountId where e.id = ?`, lu!.id).unreadCount).toBe(avant);
    });

    await etape("« nécessite action » (local) : posé puis retiré, compteur et base suivent", async () => {
      test.skip(!lu, "aucun message lu hors comptes de démonstration dans la base");
      const workflowAvant = un<{ workflow: string }>(`select workflow from Email where id = ?`, lu!.id).workflow;
      test.skip(workflowAvant !== "NONE", "le message choisi a déjà un statut de traitement");
      const avant = nombre(`select count(*) n ${VISIBLES} and e.workflow = 'NEEDS_ACTION'`);
      const puceStatut = page.getByRole("group", { name: "Filtrer par statut" }).getByRole("button", { name: /^Nécessite action/ });
      // Interface de master : un seul bouton bascule « Nécessite une action », son état est porté par `aria-pressed`.
      const bascule = lecture.getByRole("button", { name: "Nécessite une action", exact: true });
      await expect(bascule).toHaveAttribute("aria-pressed", "false");
      await bascule.click();
      await attendreToast(page, "Marqué « À traiter »");
      await expect(bascule).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => un<{ workflow: string }>(`select workflow from Email where id = ?`, lu!.id).workflow).toBe("NEEDS_ACTION");
      await expect(puceStatut).toHaveText(`Nécessite action${avant + 1}`);
      await bascule.click();
      await attendreToast(page, "Repère « À traiter » retiré");
      await expect(bascule).toHaveAttribute("aria-pressed", "false");
      await expect.poll(() => un<{ workflow: string }>(`select workflow from Email where id = ?`, lu!.id).workflow).toBe("NONE");
      await expect(puceStatut).toHaveText(avant > 0 ? `Nécessite action${avant}` : "Nécessite action");
    });

    await etape("ouverture d'un message non lu : la lecture automatique est refusée proprement, il reste non lu", async () => {
      const nonLu = un<{ id: string; subject: string } | undefined>(`select e.id, e.subject ${VISIBLES} ${HORS_DEMO} and e.isRead = 0 order by e.receivedAt desc, e.id desc limit 1`);
      test.skip(!nonLu, "aucun message non lu hors comptes de démonstration dans la base");
      await liste.locator(`[data-email-id="${nonLu!.id}"] > button`).click();
      await memeTexte(lecture.getByRole("heading", { level: 2 }), nonLu!.subject, "sujet du message non lu ouvert");
      await attendreToast(page, REFUS_IDENTIFIANTS);
      expect(nombre(`select isRead n from Email where id = ?`, nonLu!.id)).toBe(0);
      await expect(liste.locator(`[data-email-id="${nonLu!.id}"]`).getByRole("img", { name: "Non lu" })).toBeVisible();
    });
  });

  test("projets : liste réelle, kanban d'un vrai projet, carte de test créée puis supprimée", async ({ page }) => {
    const projets = nombre(`select count(*) n from Project`);
    test.skip(projets === 0, "aucun projet dans la base copiée");

    await etape("/projects : une carte par projet", async () => {
      await page.goto("/projects");
      await expect(page.getByRole("heading", { name: "Projets", level: 1 })).toBeVisible();
      await expect(page.locator('main a[href^="/projects/"]')).toHaveCount(projets);
    });

    // Projet réel : le plus récemment modifié (comme la liste). Choisi à l'exécution, jamais écrit dans la spec.
    const projet = un<{ id: string; name: string; status: string }>(`select id, name, status from Project order by updatedAt desc, id desc limit 1`);
    const parStatut = () =>
      Object.fromEntries(lire<{ status: string; n: number }>(`select status, count(*) n from Milestone where projectId = ? group by status`, projet.id).map((r) => [r.status, Number(r.n)]));
    const COLONNES: Record<string, string> = { TODO: "À faire", DOING: "En cours", BLOCKED: "Bloqué", DONE: "Terminé" };
    const titre = uniq("e2e-carte");
    const colonneAFaire = page.getByRole("region", { name: "Colonne À faire" });

    await etape("kanban : nom du projet et nombre de tâches par colonne", async () => {
      await page.goto(`/projects/${projet.id}`);
      const h1 = page.locator("main h1").first();
      if (projet.status === "ACTIVE") await memeTexte(h1, projet.name, "nom du projet");
      else await expect(h1).toBeVisible();
      const comptes = parStatut();
      for (const [statut, libelle] of Object.entries(COLONNES)) {
        const colonne = page.getByRole("region", { name: `Colonne ${libelle}` });
        await expect(colonne.getByRole("button", { name: /^Modifier la tâche : / })).toHaveCount(comptes[statut] ?? 0);
      }
    });

    const avant = nombre(`select count(*) n from Milestone where projectId = ?`, projet.id);

    await etape("création d'une carte de test par l'ajout rapide", async () => {
      // Noms exacts : sur un vrai projet, un titre de carte (« Modifier la tâche : … ») peut contenir « fermer » ou « ajouter une tâche ».
      await colonneAFaire.getByRole("button", { name: "Ajouter une tâche", exact: true }).click();
      await colonneAFaire.getByLabel("Titre de la nouvelle tâche").fill(titre);
      await colonneAFaire.getByLabel("Titre de la nouvelle tâche").press("Enter");
      await expect(colonneAFaire.getByRole("button", { name: `Modifier la tâche : ${titre}` })).toBeVisible();
      await expect.poll(() => nombre(`select count(*) n from Milestone where projectId = ? and title = ?`, projet.id, titre)).toBe(1);
      await colonneAFaire.getByRole("button", { name: "Fermer", exact: true }).click();
    });

    await etape("après rechargement, la carte est toujours là", async () => {
      await page.reload();
      await expect(colonneAFaire.getByRole("button", { name: `Modifier la tâche : ${titre}` })).toBeVisible();
    });

    await etape("suppression de la carte de test, base revenue à l'état initial", async () => {
      await colonneAFaire.getByRole("button", { name: `Modifier la tâche : ${titre}` }).click();
      const fiche = page.getByRole("dialog");
      await expect(fiche.getByRole("heading", { name: "Modifier la tâche" })).toBeVisible();
      await fiche.getByRole("button", { name: "Supprimer", exact: true }).click();
      const confirmation = fiche.getByRole("alertdialog", { name: "Confirmer la suppression de la tâche" });
      await expect(confirmation).toContainText("Supprimer cette tâche définitivement ?");
      await confirmation.getByRole("button", { name: "Oui, supprimer", exact: true }).click();
      await attendreToast(page, "Tâche supprimée");
      await expect(colonneAFaire.getByRole("button", { name: `Modifier la tâche : ${titre}` })).toHaveCount(0);
      expect(nombre(`select count(*) n from Milestone where projectId = ?`, projet.id)).toBe(avant);
      await page.reload();
      await expect(colonneAFaire.getByRole("button", { name: `Modifier la tâche : ${titre}` })).toHaveCount(0);
    });
  });

  test("comptes : liste réelle présentée proprement, secrets illisibles sans plantage, aucune synchronisation", async ({ page }) => {
    const liste = comptes();
    await page.goto("/accounts");
    await expect(page.getByRole("heading", { name: "Comptes email", level: 1 })).toBeVisible();

    await etape("une carte par compte, statut conforme à la base", async () => {
      await expect(page.locator("main li h3")).toHaveCount(liste.length);
      const LIBELLES: Record<string, string> = { ACTIVE: "Connecté", ERROR: "Erreur", NEEDS_REAUTH: "Reconnexion requise", PAUSED: "En pause" };
      for (const [statut, libelle] of Object.entries(LIBELLES)) {
        await expect(page.locator("main li").getByText(libelle, { exact: true }), `comptes « ${libelle} »`).toHaveCount(liste.filter((c) => c.status === statut).length);
      }
      // Les comptes en erreur montrent un message et un bouton de reconnexion, sans le déclencher.
      const casses = liste.filter((c) => c.status === "ERROR" || c.status === "NEEDS_REAUTH").length;
      await expect(page.locator("main li").getByRole("link", { name: "Reconnecter avec Google" }).or(page.locator("main li").getByRole("button", { name: "Mettre à jour le mot de passe" }))).toHaveCount(casses);
    });

    await etape("réglages d'un compte : la fenêtre s'ouvre et se ferme sans erreur (identifiants non déchiffrés)", async () => {
      test.skip(liste.length === 0, "aucun compte");
      await page.getByRole("button", { name: /^Réglages de / }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
    });

    await etape("aucune donnée de compte modifiée", async () => {
      expect(comptes()).toEqual(liste);
    });
  });

  test("pages d'ensemble : chargement sans erreur avec les vraies données", async ({ page }) => {
    for (const chemin of ["/alerts", "/sessions", "/crm", "/events", "/youtube", "/seo", "/seo/superviseur", "/seo/operations", "/seo/autopilote"]) {
      await etape(`${chemin} se charge`, async () => {
        const res = await page.goto(chemin);
        expect(res?.status(), chemin).toBeLessThan(400);
        await expect(page.getByRole("heading").first()).toBeVisible();
        await expect(page.getByText("Cette page SEO n'a pas pu être chargée")).toHaveCount(0);
        await page.waitForLoadState("networkidle").catch(() => undefined);
      });
    }
  });

  test("mots-clés hérités (orphelins) : panneau sur un nouveau site, rattachement selon ce que l'interface propose", async ({ page, request }) => {
    const orphelinsAvant = nombre(`select count(*) n from SeoKeyword where seoSiteId is null`);
    test.skip(orphelinsAvant === 0, "aucun mot-clé orphelin dans la base copiée");
    const site = await etape("création d'un site SEO", () => creerSite(request));
    // Rattachables : orphelins dont l'ancienne clé de site vaut l'id (ou l'UUID Umami) de CE site (src/lib/seo/site-keywords.ts).
    const rattachables = () => nombre(`select count(*) n from SeoKeyword where seoSiteId is null and siteId = ?`, site.id);
    const orphelins = () => nombre(`select count(*) n from SeoKeyword where seoSiteId is null`);
    const panneau = page.getByRole("region", { name: "Mots-clés hérités" });

    const verifierPanneau = async () => {
      const total = orphelins();
      const r = rattachables();
      await expect(panneau).toBeVisible();
      await expect(panneau.locator("p").first()).toHaveText(
        r === 0 ? "Aucun mot-clé hérité ne correspond à ce site." : `${pluriel(r, "mot-clé hérité peut être repris", "mots-clés hérités peuvent être repris")} par ce site.`,
      );
      await expect(panneau.locator("p").nth(1)).toContainText(`${pluriel(total, "mot-clé hérité n'est rattaché", "mots-clés hérités ne sont rattachés")} à aucun site au total`);
      if (total - r > 0) await expect(panneau.locator("p").nth(1)).toContainText(`${pluriel(total - r, "appartient", "appartiennent")} à un autre site ou à un site supprimé`);
      const bouton = panneau.getByRole("button", { name: "Rattacher à ce site" });
      if (r === 0) await expect(bouton).toBeDisabled();
      else await expect(bouton).toBeEnabled();
    };

    await etape("vue d'ensemble : panneau affiché avec les nombres de la base", async () => {
      await page.goto(`/seo/${site.id}/positions/vue-ensemble`);
      await expect(page.getByRole("heading", { name: "Vue d'ensemble", level: 2 })).toBeVisible();
      await verifierPanneau();
    });

    await etape("rattachement si l'interface le propose, sinon rien ne bouge", async () => {
      const r = rattachables();
      if (r > 0) {
        await panneau.getByRole("button", { name: "Rattacher à ce site" }).click();
        await expect(panneau.getByText(/^Rattachement : /)).toBeVisible();
        await expect.poll(rattachables).toBe(0);
      } else {
        expect(orphelins()).toBe(orphelinsAvant);
      }
    });

    await etape("après rechargement : état persistant, cohérent avec la base", async () => {
      await page.reload();
      await expect(page.getByRole("heading", { name: "Vue d'ensemble", level: 2 })).toBeVisible();
      if (orphelins() > 0) await verifierPanneau();
      else await expect(panneau).toHaveCount(0);
      const suivis = nombre(`select count(*) n from SeoKeyword where seoSiteId = ? and status = 'TRACKED'`, site.id);
      if (suivis > 0) await expect(page.getByText(`${suivis} / 500 mots-clés suivis`).first()).toBeVisible();
    });
  });
});
