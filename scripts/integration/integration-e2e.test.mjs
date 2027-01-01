/**
 * Test d'intégration de bout en bout sur un petit dépôt git factice (aucun réseau) : un dépôt « distant » nu local,
 * un site statique minimal, trois branches claude/* dont deux en conflit. Vérifie : conflit géré sans bloquer les autres,
 * jamais d'écriture sur la branche par défaut, branche d'intégration poussée, site toujours arrêté, option --keep-running.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installSignalHandlers, runIntegration } from "./integrate.mjs";
import { stopProcessTree, trackedPids } from "./preview.mjs";

const PORT_RANGE = "4420-4460";

const page = ({ title, description, h1, canonical }) => `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${canonical}">
</head>
<body>
<h1>${h1}</h1>
<p>Contenu de la page.</p>
</body>
</html>
`;

const HOME = page({
  title: "Cabinet Exemple — conseil en gestion",
  description: "Le cabinet Exemple accompagne les entreprises dans leur gestion, leur organisation et leur croissance au quotidien.",
  h1: "Bienvenue",
  canonical: "https://exemple.test/",
});

let root;
let remoteDir;
let cloneDir;
let seedDir;

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

const sha = (cwd, ref) => git(cwd, "rev-parse", ref);

/** Crée une branche claude/… depuis main, y applique `edit()` et la pousse. */
function pushBranch(name, edit, message) {
  git(seedDir, "checkout", "-q", "-B", name, "main");
  edit();
  git(seedDir, "add", "-A");
  git(seedDir, "commit", "-q", "-m", message);
  git(seedDir, "push", "-q", "origin", `${name}:${name}`);
  git(seedDir, "checkout", "-q", "main");
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "mc-integration-e2e-"));
  remoteDir = join(root, "origin.git");
  seedDir = join(root, "seed");
  cloneDir = join(root, "site");
  mkdirSync(remoteDir);
  git(remoteDir, "init", "-q", "--bare", "-b", "main");
  mkdirSync(seedDir);
  git(seedDir, "init", "-q", "-b", "main");
  writeFileSync(join(seedDir, "index.html"), HOME);
  writeFileSync(join(seedDir, "robots.txt"), "User-agent: *\nAllow: /\nSitemap: /sitemap.xml\n");
  writeFileSync(join(seedDir, "sitemap.xml"), '<?xml version="1.0"?><urlset><url><loc>https://exemple.test/</loc></url></urlset>\n');
  git(seedDir, "add", "-A");
  git(seedDir, "commit", "-q", "-m", "site initial");
  git(seedDir, "remote", "add", "origin", remoteDir);
  git(seedDir, "push", "-q", "origin", "main:main");

  // a : change le H1 et la description de l'accueil
  pushBranch(
    "claude/a",
    () =>
      writeFileSync(
        join(seedDir, "index.html"),
        HOME.replace("<h1>Bienvenue</h1>", "<h1>Conseil en gestion pour les PME</h1>").replace("au quotidien", "à chaque étape de leur développement"),
      ),
    "feat: h1 de l'accueil",
  );
  // b : modifie la même ligne que a → conflit
  pushBranch("claude/b", () => writeFileSync(join(seedDir, "index.html"), HOME.replace("<h1>Bienvenue</h1>", "<h1>Cabinet de conseil</h1>")), "feat: autre h1");
  // c : nouvelle page (et mise à jour du sitemap) sans toucher aux fichiers de a et b
  pushBranch(
    "claude/c",
    () => {
      writeFileSync(
        join(seedDir, "contact.html"),
        page({
          title: "Contact — Cabinet Exemple",
          description: "Contactez le cabinet Exemple pour un premier échange gratuit sur vos besoins de conseil en gestion.",
          h1: "Nous contacter",
          canonical: "https://exemple.test/contact.html",
        }),
      );
      writeFileSync(
        join(seedDir, "sitemap.xml"),
        '<?xml version="1.0"?><urlset><url><loc>https://exemple.test/</loc></url><url><loc>https://exemple.test/contact.html</loc></url></urlset>\n',
      );
    },
    "feat: page contact",
  );
  git(root, "clone", "-q", remoteDir, cloneDir);
}, 120_000);

afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* Windows : fichier encore verrouillé, dossier temporaire */
  }
});

const baseOpts = (extra = {}) => ({
  repoDir: cloneDir,
  remote: "origin",
  defaultBranch: null,
  integrationBranch: null,
  branches: ["claude/a", "claude/b", "claude/c"],
  pages: [],
  installCommand: null,
  buildCommand: null,
  startCommand: null,
  previewPort: null,
  out: null,
  workRoot: join(root, "work"),
  keepRunning: false,
  noPush: false,
  noBaseline: false,
  portRangeRaw: PORT_RANGE,
  ...extra,
});

const quiet = { log: () => {} };
const remoteRefs = () => git(remoteDir, "for-each-ref", "--format=%(refname:short) %(objectname)", "refs/heads");
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("intégration sur un dépôt factice", () => {
  it("fusionne a et c, note le conflit de b, teste le site, pousse claude/integration sans toucher à main", { timeout: 180_000 }, async () => {
    const mainBefore = sha(remoteDir, "refs/heads/main");
    const r = await runIntegration(baseOpts(), quiet);

    expect(r.defaultBranch).toBe("main");
    expect(r.integrationBranch).toBe("claude/integration");
    expect(r.branches.map((b) => [b.name, b.status])).toEqual([
      ["claude/a", "integree"],
      ["claude/b", "conflit"],
      ["claude/c", "integree"],
    ]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0].branch).toBe("claude/b");
    expect(r.conflicts[0].files).toContain("index.html");

    // pages : l'accueil + la page ajoutée par c
    expect(r.pages).toEqual(["/", "/contact.html"]);
    expect(r.detection.kind).toBe("static");
    expect(r.steps.install.skipped).toBe(true);
    expect(r.steps.start.ok).toBe(true);
    expect(r.smoke.errors).toBe(0);
    expect(r.smoke.pages.map((p) => p.status)).toEqual([200, 200]);

    // avant/après
    expect(r.baseline.ran).toBe(true);
    expect(r.comparison.hasBaseline).toBe(true);
    expect(r.comparison.newIssues.filter((i) => i.level === "error")).toEqual([]);

    // verdict : un conflit → à corriger, jamais « prêt »
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.summaryMarkdown).toMatch(/claude\/b/);
    expect(r.summaryMarkdown).toMatch(/CONFLIT/);

    // la branche d'intégration est poussée, elle contient a et c mais pas b ; main est intacte
    expect(r.push.done).toBe(true);
    expect(sha(remoteDir, "refs/heads/main")).toBe(mainBefore);
    expect(remoteRefs()).toMatch(/^claude\/integration /m);
    const integ = sha(remoteDir, "refs/heads/claude/integration");
    expect(integ).toBe(r.integrationSha);
    const index = git(remoteDir, "show", "claude/integration:index.html");
    expect(index).toMatch(/Conseil en gestion pour les PME/);
    expect(index).not.toMatch(/Cabinet de conseil/);
    expect(git(remoteDir, "show", "claude/integration:contact.html")).toMatch(/Nous contacter/);

    // le clone de départ n'a pas été touché (HEAD, branche courante, aucun fichier modifié, aucune branche locale créée)
    expect(git(cloneDir, "status", "--porcelain")).toBe("");
    expect(git(cloneDir, "branch", "--list", "claude/*")).toBe("");

    // site arrêté, worktrees nettoyés, résultat écrit
    expect(existsSync(r.resultFile)).toBe(true);
    expect(JSON.parse(readFileSync(r.resultFile, "utf8")).verdict).toBe("NEEDS_FIX");
    expect(r.preview).toBeNull();
    expect(git(cloneDir, "worktree", "list").match(/^.+$/gm)).toHaveLength(1);
  });

  it("se relance sans erreur (la branche d'intégration existe déjà) et donne READY_TO_MERGE sans conflit", { timeout: 180_000 }, async () => {
    const mainBefore = sha(remoteDir, "refs/heads/main");
    const r = await runIntegration(baseOpts({ branches: ["claude/a", "claude/c"], noBaseline: true }), quiet);
    expect(r.branches.map((b) => b.status)).toEqual(["integree", "integree"]);
    expect(r.verdict).toBe("READY_TO_MERGE");
    expect(r.push.done).toBe(true);
    expect(sha(remoteDir, "refs/heads/main")).toBe(mainBefore);
    expect(sha(remoteDir, "refs/heads/claude/integration")).toBe(r.integrationSha);
    expect(git(remoteDir, "show", "claude/integration:index.html")).not.toMatch(/Cabinet de conseil/);
  });

  it("juge les pages neuves avec le domaine public fourni et un lien 404 ajouté comme une erreur de la PR", { timeout: 180_000 }, async () => {
    const neuve = (name, canonical, body = "") =>
      writeFileSync(
        join(seedDir, `${name}.html`),
        page({
          title: "Accompagnement — Cabinet Exemple",
          description: "Le cabinet Exemple vous accompagne dans la durée, du diagnostic à la mise en place de votre organisation.",
          h1: "Accompagnement",
          canonical,
        }).replace("<p>", `${body}<p>`),
      );
    // Sitemap à deux hôtes : sans le domaine fourni, aucun hôte ne peut être déduit.
    const sitemap = '<urlset><url><loc>https://exemple.test/</loc></url><url><loc>https://aide.exemple.test/</loc></url></urlset>\n';
    pushBranch("claude/saine", () => (neuve("saine", "https://exemple.test/saine.html"), writeFileSync(join(seedDir, "sitemap.xml"), sitemap)), "feat: page saine");
    pushBranch(
      "claude/defauts",
      () => (neuve("defauts", "https://autre.test/defauts.html", '<a href="/nexiste-pas.html">lien</a>'), writeFileSync(join(seedDir, "sitemap.xml"), sitemap)),
      "feat: page avec défauts",
    );

    const sans = await runIntegration(baseOpts({ branches: ["claude/saine"], noPush: true }), quiet);
    expect(sans.siteOrigin).toBeNull();
    const ok = await runIntegration(baseOpts({ branches: ["claude/saine"], siteOrigin: "https://exemple.test", noPush: true }), quiet);
    expect(ok.siteOrigin).toBe("https://exemple.test");
    expect(ok.verdict, ok.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(ok.comparison.newIssues.map((i) => `${i.code}:${i.level}`)).toEqual(["sitemap_page_missing:warn"]);

    const ko = await runIntegration(baseOpts({ branches: ["claude/defauts"], siteOrigin: "https://exemple.test", noPush: true }), quiet);
    expect(ko.verdict).toBe("NEEDS_FIX");
    expect(ko.reasons).toEqual([
      "SEO : /defauts.html — Canonical hors origine : « https://autre.test/defauts.html ».",
      "SEO : /defauts.html — Lien interne cassé : /nexiste-pas.html (HTTP 404).",
    ]);
  });

  it("second passage : des liens nouveaux au-delà du plafond sont vérifiés avant le verdict", { timeout: 180_000 }, async () => {
    const links = Array.from({ length: 505 }, (_, i) => `<a href="/index.html?n=${i}">${i}</a>`).join("");
    pushBranch("claude/plan", () => writeFileSync(join(seedDir, "index.html"), HOME.replace("</h1>", `</h1>${links}`)), "feat: plan du site");
    const logs = [];
    const r = await runIntegration(baseOpts({ branches: ["claude/plan"], noPush: true }), { log: (m) => logs.push(m) });
    expect(logs.join("\n")).toMatch(/5 cible\(s\) nouvelle\(s\) non vérifiée\(s\), 0 connue\(s\) : second passage/);
    expect(r.verdict, r.reasons.join("\n")).toBe("READY_TO_MERGE");
    expect(r.comparison.uncheckedNew).toEqual([]);
    expect(r.smoke.targets).toBeUndefined();
  });

  it("refuse d'écrire sur la branche par défaut, sous quelque forme que ce soit", { timeout: 120_000 }, async () => {
    const mainBefore = sha(remoteDir, "refs/heads/main");
    const refsBefore = remoteRefs();
    // 1. branche d'intégration = branche par défaut
    const r1 = await runIntegration(baseOpts({ integrationBranch: "main" }), quiet);
    expect(r1.verdict).toBe("FAILED");
    expect(r1.reasons.join(" ")).toMatch(/protégée/);
    expect(r1.push.done).toBe(false);
    // 2. hors de claude/
    const r2 = await runIntegration(baseOpts({ integrationBranch: "integration" }), quiet);
    expect(r2.verdict).toBe("FAILED");
    expect(r2.reasons.join(" ")).toMatch(/claude\//);
    // 3. la branche par défaut dans la liste à fusionner est refusée, sans bloquer les autres
    const r3 = await runIntegration(baseOpts({ branches: ["main", "claude/c"], noPush: true, noBaseline: true }), quiet);
    expect(r3.branches[0]).toMatchObject({ name: "main", status: "erreur" });
    expect(r3.branches[0].detail).toMatch(/refusée/);
    expect(r3.branches.find((b) => b.name === "claude/c").status).toBe("integree");
    expect(r3.verdict).toBe("NEEDS_FIX");
    // main et l'ensemble des branches distantes sont inchangées
    expect(sha(remoteDir, "refs/heads/main")).toBe(mainBefore);
    expect(remoteRefs()).toBe(refsBefore);
  });

  it("une branche introuvable n'empêche pas les autres", { timeout: 120_000 }, async () => {
    const r = await runIntegration(baseOpts({ branches: ["claude/inexistante", "claude/c"], noPush: true, noBaseline: true }), quiet);
    expect(r.branches.map((b) => b.status)).toEqual(["introuvable", "integree"]);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.push.reason).toBe("--no-push");
  });

  it("sans branche intégrable (aucune trouvée) : pas de site démarré, pas de poussée", { timeout: 120_000 }, async () => {
    const r = await runIntegration(baseOpts({ branches: ["claude/inexistante"], noPush: true }), quiet);
    expect(r.branches[0].status).toBe("introuvable");
    expect(r.steps.start).toBeNull();
    expect(r.push.done).toBe(false);
    expect(r.verdict).toBe("NEEDS_FIX");
  });

  it("--keep-running laisse le site en marche (PID noté) ; sans l'option il est arrêté", { timeout: 180_000 }, async () => {
    const r = await runIntegration(baseOpts({ branches: ["claude/c"], keepRunning: true, noPush: true, noBaseline: true }), quiet);
    try {
      expect(r.preview.keptRunning).toBe(true);
      expect(r.preview.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(alive(r.preview.pid)).toBe(true);
      expect(trackedPids()).not.toContain(r.preview.pid); // libéré seulement une fois noté dans le résultat
      const res = await fetch(`${r.preview.url}/contact.html`);
      expect(res.status).toBe(200);
      expect(existsSync(r.preview.worktree)).toBe(true);
    } finally {
      if (r.preview?.pid) await stopProcessTree(r.preview.pid);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(alive(r.preview.pid)).toBe(false);
    // --keep-running garde aussi le worktree : c'est à l'appelant de le retirer une fois fini
    git(cloneDir, "worktree", "remove", "--force", r.preview.worktree);

    const r2 = await runIntegration(baseOpts({ branches: ["claude/c"], noPush: true, noBaseline: true }), quiet);
    expect(r2.preview).toBeNull();
    expect(r2.previewPort).toBeGreaterThanOrEqual(4420);
    await expect(fetch(`http://127.0.0.1:${r2.previewPort}/`, { signal: AbortSignal.timeout(1500) })).rejects.toThrow();
  });

  it("une commande de démarrage qui échoue donne FAILED, rien n'est poussé, aucun processus ne reste", { timeout: 180_000 }, async () => {
    const refsBefore = remoteRefs();
    const r = await runIntegration(baseOpts({ branches: ["claude/c"], startCommand: `"${process.execPath}" -e "process.exit(3)"`, noBaseline: true }), quiet);
    expect(r.steps.start.ok).toBe(false);
    expect(r.verdict).toBe("FAILED");
    expect(r.push.done).toBe(false);
    expect(remoteRefs()).toBe(refsBefore);
  });

  it("signal pendant une étape lente : arrêt coopératif, worktrees supprimés, JSON écrit (FAILED « interrompu »)", { timeout: 180_000 }, async () => {
    const mainBefore = sha(remoteDir, "refs/heads/main");
    const refsBefore = remoteRefs();
    // étape d'installation volontairement lente : écrit son PID dans un fichier repère, puis dort
    const marker = join(root, "lent.pid");
    rmSync(marker, { force: true });
    const sleeper = join(root, "lent.cjs");
    writeFileSync(sleeper, `require("fs").writeFileSync(process.argv[2], String(process.pid)); setInterval(() => {}, 1000);`);
    const fakeProc = Object.assign(new EventEmitter(), { stderr: { write: () => true } });
    const controller = new AbortController();
    const handlers = installSignalHandlers(controller, { proc: fakeProc, forceExitMs: 120_000, exit: () => {} });
    const opts = baseOpts({ branches: ["claude/c"], installCommand: `"${process.execPath}" "${sleeper}" "${marker}"` });
    const running = runIntegration(opts, { ...quiet, signal: controller.signal });
    const t0 = Date.now();
    while (!existsSync(marker) && Date.now() - t0 < 120_000) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(existsSync(marker)).toBe(true);
    const sleeperPid = Number(readFileSync(marker, "utf8"));
    fakeProc.emit("SIGTERM"); // ce que ferait le système
    const r = await running;
    handlers.dispose();

    expect(controller.signal.aborted).toBe(true);
    expect(r.verdict).toBe("FAILED");
    expect(r.reasons.join(" ")).toMatch(/Interrompu/);
    expect(r.push.done).toBe(false);
    // le JSON est écrit, les worktrees et leurs entrées git ont disparu, le HOME jetable aussi
    expect(JSON.parse(readFileSync(r.resultFile, "utf8")).verdict).toBe("FAILED");
    const workDir = dirname(r.resultFile);
    for (const d of ["integration", "baseline", "home"]) expect(existsSync(join(workDir, d))).toBe(false);
    expect(git(cloneDir, "worktree", "list").match(/^.+$/gm)).toHaveLength(1);
    // le processus lent est mort et rien n'a bougé à distance
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(alive(sleeperPid)).toBe(false);
    expect(sha(remoteDir, "refs/heads/main")).toBe(mainBefore);
    expect(remoteRefs()).toBe(refsBefore);
  });

  it("port imposé hors de la plage ou occupé : FAILED avec un message clair, aucun faux « prêt »", { timeout: 120_000 }, async () => {
    const hors = await runIntegration(baseOpts({ branches: ["claude/c"], previewPort: 5555, noPush: true, noBaseline: true }), quiet);
    expect(hors.verdict).toBe("FAILED");
    expect(hors.reasons.join(" ")).toMatch(/hors de la plage/);
    expect(hors.steps.start).toBeNull();

    const port = 4455;
    const intrus = createServer((req, res) => res.end("autre service"));
    await new Promise((resolve) => intrus.listen(port, "127.0.0.1", resolve));
    try {
      const pris = await runIntegration(baseOpts({ branches: ["claude/c"], previewPort: port, noPush: true, noBaseline: true }), quiet);
      expect(pris.verdict).toBe("FAILED");
      expect(pris.reasons.join(" ")).toMatch(/occupé/);
      expect(pris.steps.start).toBeNull();
      expect(pris.push.done).toBe(false);
    } finally {
      await new Promise((resolve) => intrus.close(resolve));
    }
  });

  it("poussée refusée (la branche d'intégration a bougé pendant le passage) : NEEDS_FIX, jamais READY_TO_MERGE, rien d'écrasé", { timeout: 180_000 }, async () => {
    // la branche d'intégration existe déjà à distance
    git(seedDir, "push", "-q", "-f", "origin", "claude/c:claude/integration");
    const avant = sha(remoteDir, "refs/heads/claude/integration");
    // pendant l'installation, quelqu'un d'autre pousse autre chose sur la branche d'intégration
    const intrus = join(root, "intrus.cjs");
    writeFileSync(
      intrus,
      `require("child_process").execFileSync("git", ["-C", ${JSON.stringify(seedDir)}, "push", "-q", "-f", "origin", "claude/a:claude/integration"], { stdio: "ignore" });`,
    );
    const r = await runIntegration(baseOpts({ branches: ["claude/c"], installCommand: `"${process.execPath}" "${intrus}"`, noBaseline: true }), quiet);
    const apres = sha(remoteDir, "refs/heads/claude/integration");
    expect(apres).not.toBe(avant);
    expect(apres).toBe(sha(remoteDir, "refs/heads/claude/a")); // le travail de l'intrus est intact
    expect(r.push.done).toBe(false);
    expect(r.push.reason).toMatch(/échec de la poussée/);
    expect(r.verdict).toBe("NEEDS_FIX");
    expect(r.reasons.join(" ")).toMatch(/Poussée/);
    expect(r.summaryMarkdown).toMatch(/À CORRIGER/);
  });

  it("aucun secret dans le JSON, le Markdown et le journal (commandes, erreurs, branches)", { timeout: 180_000 }, async () => {
    const ghp = "ghp_" + "A1b2C3d4E5".repeat(4).slice(0, 36);
    const npm = "npm_" + "Z9y8X7w6V5".repeat(4).slice(0, 36);
    const basic = "dXNlcjpwYXNzZm9yZXZlcg==";
    const url = "https://user:motdepasse-factice@example.test/x.git";
    const secrets = [ghp, npm, "zz_secret_value", "motdepasse-factice", basic];
    const node = `"${process.execPath}"`;
    const out = join(root, "secrets-result.json");
    const lines = [];
    const r = await runIntegration(
      baseOpts({
        branches: ["claude/c", "claude/" + ghp],
        installCommand: `${node} -e "0" -- --token zz_secret_value`,
        buildCommand: `${node} -e "0" -- ${url} NPM_TOKEN=${npm}`,
        startCommand: `${node} -e "console.error('Authorization: Basic ${basic}'); process.exit(3)" -- --password zz_secret_value`,
        noBaseline: true,
        noPush: true,
        out,
      }),
      { log: (m) => lines.push(m) },
    );
    const json = readFileSync(out, "utf8");
    const all = [json, r.summaryMarkdown, lines.join("\n")];
    for (const secret of secrets) for (const text of all) expect(text).not.toContain(secret);
    // le chemin a bien été emprunté : les commandes sont présentes, masquées
    expect(JSON.parse(json).steps.install.command).toMatch(/--token \[masqué\]/);
    expect(r.summaryMarkdown).toMatch(/masqué/);
    expect(lines.join("\n")).toMatch(/--token \[masqué\]/);
  });
});
