import type { Page } from "@playwright/test";
import { attendreToast, etape, expect, test, uniq } from "./support";
import { seedDemo, seedYoutubeDemo } from "./support/seed";

// Parcours e2e YouTube avec les chaînes de démonstration (src/lib/youtube/demo.ts) : jamais synchronisées, aucun appel
// à Google. Google OAuth et YOUTUBE_API_KEY sont vides en e2e : les actions qui en dépendent doivent l'expliquer.

const CHAINE = "Baba IA & Business (démo)";
const CONCURRENTS = ["IA Facile (démo)", "Le Codeur Pressé (démo)"];

async function ouvrirYoutube(page: Page) {
  await page.goto("/youtube");
  await expect(page.getByRole("heading", { name: "YouTube", level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
}

const veille = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: "Veille concurrents", level: 2 }) });
const tableVideos = (page: Page) => page.locator("table").filter({ has: page.getByRole("columnheader", { name: "Vidéo", exact: true }) });
const idee = (page: Page, titre: string) => page.getByRole("listitem").filter({ hasText: titre });

test.describe.configure({ mode: "serial" });

test("YouTube : tableau de bord démo, Google non configuré expliqué, chaîne, vidéo, retrait d'un concurrent", async ({ page }) => {
  await etape("amorçage : chaînes YouTube démo", async () => seedYoutubeDemo());

  await etape("tableau de bord : ma chaîne démo, ses chiffres et la veille concurrents", async () => {
    await ouvrirYoutube(page);
    const carte = page.getByRole("link", { name: new RegExp(CHAINE.replace(/[()]/g, "\\$&")) });
    await expect(carte).toBeVisible();
    await expect(carte.getByText("@baba-ia-demo · démonstration")).toBeVisible();
    await expect(carte.getByText("Abonnés")).toBeVisible();
    for (const c of CONCURRENTS) await expect(veille(page).getByRole("link", { name: new RegExp(c.replace(/[()]/g, "\\$&")) })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Idées de vidéos à creuser", level: 2 })).toBeVisible();
    await expect(page.getByText("Tu peux faire une vidéo sur comment connecter Claude à WhatsApp ?")).toBeVisible();
  });

  await etape("Google non configuré : explication affichée, pas de bouton « Relier une chaîne », ajout de concurrent bloqué et expliqué", async () => {
    await expect(page.getByText("La connexion Google n'est pas encore configurée.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Relier une chaîne/ })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Relier une chaîne/ })).toHaveCount(0);
    await expect(veille(page).getByLabel("@pseudo ou adresse de la chaîne")).toBeDisabled();
    await expect(veille(page).getByRole("button", { name: "Suivre" })).toBeDisabled();
    await expect(veille(page).getByText("Relie d'abord une de tes chaînes (ou ajoute YOUTUBE_API_KEY) : il faut un accès à l'API YouTube pour lire les concurrents.")).toBeVisible();
  });

  await etape("détail de ma chaîne : titre, statistiques, vidéos, pas d'actualisation possible sur la démo", async () => {
    await page.getByRole("link", { name: new RegExp(CHAINE.replace(/[()]/g, "\\$&")) }).click();
    await expect(page).toHaveURL(/\/youtube\/[^/]+$/);
    await expect(page.getByRole("heading", { name: CHAINE, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { name: "Vidéos", level: 2 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Actualiser" })).toHaveCount(0);
    await expect(page.getByText("démo", { exact: true }).first()).toBeVisible();
  });

  await etape("tri des vidéos : « Les plus vues » classe les vidéos par vues décroissantes", async () => {
    const lignes = tableVideos(page).locator("tbody tr");
    await expect(lignes.first()).toBeVisible();
    await page.getByLabel("Trier par").selectOption({ label: "Les plus vues" });
    await expect(page.getByLabel("Trier par")).toHaveValue("views");
    // Colonne « Vues » au format de formatBig : « 9 800 », « 61 k », « 1,2 M ».
    const enNombre = (t: string) => {
      const m = /^([\d\s,]+)\s*(k|M|Md)?$/.exec(t.trim()); // \s couvre aussi les espaces insécables de Intl
      if (!m) return Number.NaN;
      const v = Number(m[1].replace(/\s/g, "").replace(",", "."));
      return v * (m[2] === "k" ? 1e3 : m[2] === "M" ? 1e6 : m[2] === "Md" ? 1e9 : 1);
    };
    await expect(async () => {
      const vues = (await lignes.evaluateAll((trs) => trs.map((tr) => tr.querySelectorAll("td")[1]?.textContent ?? ""))).map(enNombre);
      expect(vues.length).toBeGreaterThan(1);
      expect(vues.every((v) => Number.isFinite(v)), `vues lues : ${vues.join(" | ")}`).toBe(true);
      expect(vues).toEqual([...vues].sort((a, b) => b - a));
    }).toPass();
  });

  let titreVideo = "";
  await etape("fiche d'une vidéo : titre, publication impossible sur la démo et expliquée", async () => {
    const lien = tableVideos(page).locator("tbody tr").first().getByRole("link");
    titreVideo = ((await lien.locator("span.line-clamp-2").textContent()) ?? "").trim();
    expect(titreVideo.length).toBeGreaterThan(3);
    await lien.click();
    await expect(page).toHaveURL(/\/youtube\/videos\/[^/]+$/);
    await expect(page.getByRole("heading", { name: titreVideo, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Publier sur YouTube" })).toBeDisabled();
    await expect(page.getByText("Indisponible sur la chaîne de démonstration.")).toBeVisible();
  });

  await etape("transcription : ajout d'un fichier SRT, persistance, puis retrait", async () => {
    const srt = "1\n00:00:00,000 --> 00:00:02,000\nBonjour à tous\n\n2\n00:00:02,000 --> 00:00:05,000\nAujourd'hui on automatise tout\n";
    await page.getByLabel("Ajouter un fichier SRT").setInputFiles({ name: "video.srt", mimeType: "text/plain", buffer: Buffer.from(srt, "utf8") });
    await attendreToast(page, "Transcription enregistrée.");
    await expect(page.getByText("Transcription : 2 répliques.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: titreVideo, level: 1 })).toBeVisible();
    await expect(page.getByText("Transcription : 2 répliques.")).toBeVisible();
    // Master demande une confirmation avant de retirer : annuler ne change rien, accepter retire.
    const retirer = page.getByRole("button", { name: "Retirer", exact: true });
    const dialogue = new Promise<string>((resolve) => page.once("dialog", (d) => (resolve(d.message()), void d.dismiss())));
    await retirer.click();
    expect(await dialogue).toBe("Retirer la transcription de cette vidéo ? Tu pourras en ajouter une autre ensuite.");
    await expect(page.getByText("Transcription : 2 répliques.")).toBeVisible();
    page.once("dialog", (d) => void d.accept());
    await retirer.click();
    await attendreToast(page, "Transcription retirée.");
    await expect(page.getByText(/Pas de transcription/)).toBeVisible();
  });

  await etape("une chaîne inconnue est annoncée clairement", async () => {
    await page.goto("/youtube/chaine-inexistante");
    await expect(page.getByText("Cette chaîne n'est plus suivie.")).toBeVisible();
  });

  await etape("retirer un concurrent : annulation possible, puis retrait confirmé et persistant", async () => {
    await ouvrirYoutube(page);
    const retirer = veille(page).getByRole("button", { name: `Retirer ${CONCURRENTS[1]} de la veille` });
    page.once("dialog", (d) => void d.dismiss());
    await retirer.click();
    await expect(retirer).toBeVisible();
    page.once("dialog", (d) => {
      expect(d.message()).toContain(`Retirer « ${CONCURRENTS[1]} » de la veille ?`);
      void d.accept();
    });
    await retirer.click();
    await expect(veille(page).getByRole("link", { name: new RegExp(CONCURRENTS[1].replace(/[()]/g, "\\$&")) })).toHaveCount(0);
    await ouvrirYoutube(page);
    await expect(veille(page).getByRole("link", { name: new RegExp(CONCURRENTS[1].replace(/[()]/g, "\\$&")) })).toHaveCount(0);
    await expect(veille(page).getByRole("link", { name: new RegExp(CONCURRENTS[0].replace(/[()]/g, "\\$&")) })).toBeVisible();
  });
});

test("idées de vidéos : ajout, validation, écarter/remettre, envoi au Kanban du projet affiché", async ({ page, request }) => {
  await etape("amorçage : chaînes YouTube démo et projets démo", async () => {
    seedYoutubeDemo();
    seedDemo();
  });

  // Un projet en pause, modifié en dernier : c'est le premier de la liste complète des projets, mais il n'est pas proposé.
  const projetEnPause = `Projet en pause ${uniq("yt")}`;
  await etape("préparation : un projet en pause, le plus récemment modifié", async () => {
    const res = await request.post("/api/projects", { data: { name: projetEnPause } });
    expect(res.status()).toBe(201);
    const { id } = (await res.json()) as { id: string };
    const patch = await request.patch(`/api/projects/${id}`, { data: { status: "PAUSED" } });
    expect(patch.status()).toBeLessThan(300);
  });

  await etape("/youtube/ideas : idées démo « À trier »", async () => {
    await page.goto("/youtube/ideas");
    await expect(page.getByRole("heading", { name: "Idées de vidéos", level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("navigation", { name: "Statut des idées", exact: true }).getByRole("button", { name: "À trier" })).toHaveAttribute("aria-pressed", "true");
    await expect(idee(page, "Tu peux faire une vidéo sur comment connecter Claude à WhatsApp ?")).toBeVisible();
  });

  const titre = `Je teste 5 agents IA pour mes clients ${uniq("idee")}`;
  await etape("ajout d'une idée : bouton inactif tant que le sujet est trop court, puis idée listée", async () => {
    const ajouter = page.getByRole("button", { name: "Ajouter", exact: true });
    await page.getByLabel("Sujet").fill("ab");
    await expect(ajouter).toBeDisabled();
    await page.getByLabel("Sujet").fill(titre);
    await page.getByLabel("Notes (facultatif)").fill("Comparer coût, délai de réponse et qualité.");
    await ajouter.click();
    await attendreToast(page, "Idée ajoutée.");
    await expect(page.getByLabel("Sujet")).toHaveValue("");
    await expect(idee(page, titre)).toBeVisible();
    await expect(idee(page, titre).getByText("Comparer coût, délai de réponse et qualité.")).toBeVisible();
  });

  await etape("filtre par source : « Ajoutée à la main » ne garde que les idées manuelles", async () => {
    const options = await page.getByLabel("Source").locator("option").allTextContents();
    const manuelle = options.find((o) => /main|manuel/i.test(o));
    expect(manuelle, `options de source : ${options.join(", ")}`).toBeTruthy();
    await page.getByLabel("Source").selectOption({ label: manuelle! });
    await expect(idee(page, titre)).toBeVisible();
    await expect(idee(page, "Tu peux faire une vidéo sur comment connecter Claude à WhatsApp ?")).toHaveCount(0);
    await page.getByLabel("Source").selectOption({ label: "Toutes" });
  });

  await etape("écarter l'idée : elle passe dans « Écartées », persistant après rechargement, puis la remettre", async () => {
    await idee(page, titre).getByRole("button", { name: "Écarter l'idée" }).click();
    await attendreToast(page, "Idée écartée (retrouve-la dans « Écartées »).");
    await expect(idee(page, titre)).toHaveCount(0);
    await page.reload();
    await expect(idee(page, "Tu peux faire une vidéo sur comment connecter Claude à WhatsApp ?")).toBeVisible();
    await expect(idee(page, titre)).toHaveCount(0);
    await page.getByRole("navigation", { name: "Statut des idées", exact: true }).getByRole("button", { name: "Écartées" }).click();
    await expect(idee(page, titre)).toBeVisible();
    await idee(page, titre).getByRole("button", { name: "Remettre l'idée" }).click();
    await attendreToast(page, "Idée remise dans « À trier ».");
    await expect(idee(page, titre)).toHaveCount(0);
    await page.getByRole("navigation", { name: "Statut des idées", exact: true }).getByRole("button", { name: "À trier" }).click();
    await expect(idee(page, titre)).toBeVisible();
  });

  let projetAffiche = "";
  await etape("envoyer l'idée au Kanban sans changer de projet : la carte va dans le projet affiché", async () => {
    await idee(page, titre).getByRole("button", { name: "Au Kanban" }).click();
    const choix = idee(page, titre).getByLabel("Projet");
    await expect(choix).toBeVisible();
    await expect(choix.locator("option", { hasText: projetEnPause })).toHaveCount(0);
    projetAffiche = ((await choix.locator("option:checked").textContent()) ?? "").trim();
    expect(projetAffiche).not.toBe("");
    await idee(page, titre).getByRole("button", { name: "Ajouter", exact: true }).click();
    await attendreToast(page, "Idée ajoutée au Kanban (« À faire »).");
    await expect(idee(page, titre)).toHaveCount(0);
    await page.getByRole("navigation", { name: "Statut des idées", exact: true }).getByRole("button", { name: "Planifiées" }).click();
    await expect(idee(page, titre).getByText("dans le Kanban")).toBeVisible();
  });

  await etape("la carte est dans le Kanban du projet affiché, pas dans le projet en pause", async () => {
    const projets = (await (await request.get("/api/projects")).json()) as Array<{ id: string; name: string }>;
    const cible = projets.find((p) => p.name === projetAffiche);
    const pause = projets.find((p) => p.name === projetEnPause);
    expect(cible && pause).toBeTruthy();
    await page.goto(`/projects/${cible!.id}`);
    await expect(page.getByRole("heading", { name: projetAffiche, level: 1 })).toBeVisible();
    // Carte visée par son nom accessible (master ajoute un libellé masqué « Déplacer la tâche « … » » qui contient aussi le titre).
    const carte = page.getByRole("button", { name: `Modifier la tâche : 🎬 ${titre}`, exact: true });
    await expect(carte).toBeVisible();
    await page.goto(`/projects/${pause!.id}`);
    await expect(page.getByRole("heading", { name: projetEnPause, level: 1 })).toBeVisible();
    await expect(carte).toHaveCount(0);
    await expect(page.getByText(titre)).toHaveCount(0);
  });

});
