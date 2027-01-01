/**
 * Logique pure de l'outil d'intégration (aucune entrée/sortie) : lecture des options, garde-fous sur les noms de
 * branches, verdict et résumé Markdown. Tout ce qui touche à git, aux processus ou au réseau est ailleurs
 * (git.mjs, preview.mjs, smoke.mjs) ; l'orchestration est dans integrate.mjs.
 */
import { basename } from "node:path";
import { maskSecrets } from "./preview.mjs";
import { clip, groupIssues } from "./smoke.mjs";

export const DEFAULT_INTEGRATION_BRANCH = "claude/integration";
/** Seules les branches sous ce préfixe peuvent être poussées ou intégrées. */
export const CLAUDE_PREFIX = "claude/";
/** Noms qui ne sont jamais écrits, quelle que soit la configuration. */
const ALWAYS_PROTECTED = new Set(["main", "master", "develop", "production", "prod", "release", "HEAD"]);
export const VERDICTS = ["READY_TO_MERGE", "NEEDS_FIX", "FAILED"];

/** « docker exec foo git » → ["docker","exec","foo","git"] (même convention que le relais : GIT_CMD). */
export function splitCommand(cmd) {
  const out = [];
  let cur = "";
  let quote = null;
  let started = false;
  for (const ch of String(cmd ?? "")) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) out.push(cur);
      cur = "";
      started = false;
    } else {
      cur += ch;
    }
  }
  if (started || cur) out.push(cur);
  return out;
}

/** Nom de branche acceptable : pas d'option déguisée, pas de `..`, pas de caractère de contrôle ni d'espace, ni de joker git. */
export function isValidRefName(name) {
  if (typeof name !== "string" || !name || name.length > 200) return false;
  if (name.startsWith("-") || name.startsWith("/") || name.endsWith("/") || name.endsWith(".") || name.endsWith(".lock")) return false;
  if (name.includes("..") || name.includes("//") || name.includes("@{") || name.includes("\\")) return false;
  if (/[\s~^:?*[\]\x00-\x1f\x7f]/.test(name)) return false;
  return name.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"));
}

/** La branche est-elle protégée ? (branche par défaut du dépôt, `main`, `master`, `HEAD`… : jamais écrite.) */
export function isProtectedBranch(branch, defaultBranch) {
  const b = String(branch ?? "").replace(/^refs\/heads\//, "");
  if (!b) return true;
  if (defaultBranch && b === String(defaultBranch).replace(/^refs\/heads\//, "")) return true;
  return ALWAYS_PROTECTED.has(b);
}

/**
 * Garde-fou unique avant toute écriture distante : lève une erreur si la branche n'est pas une branche `claude/…`
 * valide ou si c'est la branche par défaut / une branche protégée.
 */
export function assertWritableBranch(branch, defaultBranch) {
  if (!isValidRefName(branch)) throw new Error(`Nom de branche invalide : « ${branch} ».`);
  if (isProtectedBranch(branch, defaultBranch)) throw new Error(`Écriture refusée : « ${branch} » est la branche par défaut ou une branche protégée.`);
  if (!branch.startsWith(CLAUDE_PREFIX)) throw new Error(`Écriture refusée : « ${branch} » n'est pas sous « ${CLAUDE_PREFIX} ».`);
  return branch;
}

/** Nom de la branche d'intégration : défaut `claude/integration`, toujours sous `claude/`, jamais la branche par défaut. */
export function resolveIntegrationBranch(raw, defaultBranch) {
  const name = String(raw ?? "").trim() || DEFAULT_INTEGRATION_BRANCH;
  assertWritableBranch(name, defaultBranch);
  return name;
}

/** Branches de PR à intégrer : sous `claude/`, valides, sans doublon, ni la branche par défaut ni la branche d'intégration. */
export function sanitizePrBranches(list, { defaultBranch, integrationBranch } = {}) {
  const accepted = [];
  const rejected = [];
  const seen = new Set();
  for (const raw of list ?? []) {
    const name = String(raw ?? "").trim().replace(/^refs\/heads\//, "").replace(/^origin\//, "");
    if (!name || seen.has(name)) continue;
    seen.add(name);
    if (!isValidRefName(name)) rejected.push({ name, reason: "nom de branche invalide" });
    else if (isProtectedBranch(name, defaultBranch)) rejected.push({ name, reason: "branche par défaut ou protégée" });
    else if (!name.startsWith(CLAUDE_PREFIX)) rejected.push({ name, reason: `hors de « ${CLAUDE_PREFIX} »` });
    else if (name === integrationBranch) rejected.push({ name, reason: "c'est la branche d'intégration elle-même" });
    else accepted.push(name);
  }
  return { accepted, rejected };
}

/**
 * Arguments du `git push`. La seule forme produite est `push [--force-with-lease=ref:sha] remote HEAD:refs/heads/<branche>` :
 * refspec explicite (jamais de `--all`, de `--mirror` ni de `+`), jamais la branche par défaut. Le « bail » ne sert que pour
 * la branche d'intégration elle-même, reconstruite à chaque passage à partir de la branche par défaut.
 */
export function buildPushArgs({ remote, branch, defaultBranch, leaseSha }) {
  assertWritableBranch(branch, defaultBranch);
  if (!remote || /^-/.test(remote)) throw new Error("Nom de dépôt distant invalide.");
  const args = ["push"];
  if (leaseSha) {
    if (!/^[0-9a-f]{7,64}$/i.test(leaseSha)) throw new Error("Empreinte attendue invalide pour --force-with-lease.");
    args.push(`--force-with-lease=refs/heads/${branch}:${leaseSha}`);
  }
  args.push(remote, `HEAD:refs/heads/${branch}`);
  return args;
}

/**
 * Adresse publique des sites suivis, par dépôt GitHub. Copie de `origin` dans docs/superviseur/sites.json (un test vérifie l'accord) :
 * ce fichier n'est pas embarqué dans l'image du superviseur, qui ne reçoit que les modules *.mjs.
 */
export const SITE_ORIGINS = Object.freeze({
  "bkourouma/allianceconsultants_net": "https://allianceconsultants.net",
  "bkourouma/cliniquepro_web_v2": "https://cliniquepro.cloud",
  "bkourouma/ecoledigitale_web": "https://ecoledigitale.cloud",
  "bkourouma/immotopia_website_v2": "https://immotopia.cloud",
});

/** Adresse publique du site d'après l'adresse du dépôt distant (https ou ssh), ou null si le dépôt n'est pas connu. */
export function siteOriginFromRemote(remoteUrl) {
  const m = /(?:^|[/@.])github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/i.exec(String(remoteUrl ?? "").trim());
  const repo = m?.[1].toLowerCase();
  return repo && Object.hasOwn(SITE_ORIGINS, repo) ? SITE_ORIGINS[repo] : null;
}

/** Normalise une adresse de site fournie en option (« https://exemple.fr/… » → origine), ou null si elle est invalide. */
export function normalizeSiteOrigin(raw) {
  try {
    const url = new URL(String(raw).trim());
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url.origin : null;
  } catch {
    return null;
  }
}

const INT = (v, d, min, max) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : d;
};

/** Plafonds de durée (millisecondes), modifiables par variables d'environnement. */
export function timeoutsFromEnv(env = process.env) {
  return {
    installMs: INT(env.MC_INTEGRATION_INSTALL_TIMEOUT_MIN, 10, 1, 120) * 60_000,
    buildMs: INT(env.MC_INTEGRATION_BUILD_TIMEOUT_MIN, 10, 1, 120) * 60_000,
    startMs: INT(env.MC_INTEGRATION_START_TIMEOUT_S, 60, 5, 600) * 1000,
    pageMs: INT(env.MC_INTEGRATION_PAGE_TIMEOUT_S, 8, 1, 60) * 1000,
    totalMs: INT(env.MC_INTEGRATION_TOTAL_MIN, 30, 2, 240) * 60_000,
    logChars: INT(env.MC_INTEGRATION_LOG_CHARS, 4000, 500, 20_000),
  };
}

const VALUE_OPTIONS = {
  "--repo-dir": "repoDir",
  "--remote": "remote",
  "--default-branch": "defaultBranch",
  "--integration-branch": "integrationBranch",
  "--branch": "branch",
  "--branches": "branches",
  "--page": "page",
  "--pages": "pages",
  "--install-cmd": "installCommand",
  "--build-cmd": "buildCommand",
  "--start-cmd": "startCommand",
  "--preview-port": "previewPort",
  "--out": "out",
  "--work-root": "workRoot",
  "--site-origin": "siteOrigin",
};
const FLAG_OPTIONS = { "--keep-running": "keepRunning", "--no-push": "noPush", "--no-baseline": "noBaseline", "--help": "help" };

const splitList = (s) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/** Lit la ligne de commande (`--option valeur` ou `--option=valeur`). Renvoie `{ error }` en cas de mauvais usage. */
export function parseArgs(argv, env = process.env) {
  const opts = {
    repoDir: null,
    remote: "origin",
    defaultBranch: null,
    integrationBranch: null,
    branches: [],
    pages: [],
    installCommand: null,
    buildCommand: null,
    startCommand: null,
    previewPort: null,
    out: null,
    workRoot: null,
    siteOrigin: null,
    keepRunning: false,
    noPush: false,
    noBaseline: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline = null;
    const eq = arg.indexOf("=");
    if (arg.startsWith("--") && eq > 0) {
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (FLAG_OPTIONS[arg]) {
      if (inline !== null) return { error: `L'option ${arg} n'attend pas de valeur.` };
      opts[FLAG_OPTIONS[arg]] = true;
      continue;
    }
    const key = VALUE_OPTIONS[arg];
    if (!key) return { error: `Option inconnue : ${arg} (voir --help).` };
    const value = inline !== null ? inline : argv[++i];
    if (value === undefined) return { error: `L'option ${arg} attend une valeur.` };
    if (key === "branch") opts.branches.push(value);
    else if (key === "branches") opts.branches.push(...splitList(value));
    else if (key === "page") opts.pages.push(value);
    else if (key === "pages") opts.pages.push(...splitList(value));
    else if (key === "previewPort") {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) return { error: "--preview-port : entier entre 1024 et 65535 attendu." };
      opts.previewPort = port;
    } else if (key === "siteOrigin") {
      opts.siteOrigin = normalizeSiteOrigin(value);
      if (!opts.siteOrigin) return { error: "--site-origin : adresse publique du site attendue (ex. https://exemple.fr)." };
    } else opts[key] = String(value).trim() || null;
  }
  opts.portRangeRaw = env.MC_PREVIEW_PORT_RANGE ?? null;
  if (opts.help) return opts;
  if (!opts.repoDir) return { error: "--repo-dir est obligatoire (clone local du dépôt du site)." };
  if (!opts.branches.length) return { error: "Au moins une branche à intégrer est requise (--branch ou --branches)." };
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(opts.remote)) return { error: "--remote : nom de dépôt distant invalide." };
  if (opts.defaultBranch && !isValidRefName(opts.defaultBranch)) return { error: "--default-branch : nom de branche invalide." };
  return opts;
}

export const USAGE = `Intégration et prévisualisation d'un site hors production.

Usage : node scripts/integration/integrate.mjs --repo-dir <clone> --branches claude/a,claude/b [options]

  --repo-dir <dossier>          clone local du dépôt du site (obligatoire ; son dossier de travail n'est jamais modifié)
  --branch <nom> | --branches   branches de PR à fusionner, dans l'ordre (répétable / séparées par des virgules ; toutes sous claude/)
  --remote <nom>                dépôt distant (défaut origin)
  --default-branch <nom>        branche par défaut (défaut : détectée ; jamais écrite)
  --integration-branch <nom>    branche d'intégration (défaut claude/integration ; toujours sous claude/)
  --page <chemin> | --pages     pages du test de fumée (défaut : / + pages modifiées déductibles)
  --site-origin <adresse>       adresse publique du site (défaut : déduite du dépôt distant s'il est connu, sinon du sitemap)
  --install-cmd / --build-cmd / --start-cmd   commandes (défaut : détectées ; {port} remplacé dans --start-cmd)
  --preview-port <n>            port fixe, libre et compris dans MC_PREVIEW_PORT_RANGE (défaut 4100-4199) ; sinon : un port libre de cette plage
  --keep-running                laisse le site tourner (PID noté dans le résultat) et garde le dossier de travail
  --no-push                     ne pousse pas la branche d'intégration
  --no-baseline                 pas de comparaison avec la branche par défaut
  --out <fichier>               fichier du résultat JSON (défaut : <work-root>/<dépôt>-<date>/resultat-integration.json)
  --work-root <dossier>         dossier de travail (défaut : MC_INTEGRATION_WORK_ROOT ou <temp>/mc-integration)

Sortie : le résultat JSON sur la sortie standard (les journaux vont sur l'erreur standard).
Code de sortie : 0 = résultat produit (lire "verdict"), 1 = plantage inattendu, 2 = mauvais usage.`;

const otherPages = (group) => (group.others > 0 ? ` et ${group.others} autre(s) page(s)` : "");

/**
 * Verdict. FAILED = la prévisualisation n'a pas pu être produite (git, installation, build, démarrage, test de fumée), ou le contrôle est
 * incomplet : aucune page lisible, ou des cibles nouvelles non vérifiées (le relais relance). Une erreur déjà prouvée l'emporte sur un contrôle
 * incomplet : relancer ne la corrigerait pas ;
 * NEEDS_FIX = prévisualisation produite mais à corriger (conflit, branche introuvable, anomalie SEO nouvelle de niveau erreur) ;
 * READY_TO_MERGE = tout est intégré, le site tourne et aucune nouvelle erreur SEO par rapport à la branche par défaut.
 */
export function computeVerdict({ fatalError = null, branches = [], steps = {}, smoke = null, comparison = null, pushError = null } = {}) {
  const failed = [];
  const fix = [];
  // Branche d'intégration non publiée : l'utilisateur ne peut pas la relire → jamais « prêt à fusionner ».
  if (pushError) fix.push(`Poussée de la branche d'intégration en échec : ${pushError}`);
  if (fatalError) failed.push(String(fatalError));
  const integrated = branches.filter((b) => b.status === "integree");
  const conflicts = branches.filter((b) => b.status === "conflit");
  const others = branches.filter((b) => b.status === "introuvable" || b.status === "erreur");
  for (const b of conflicts) fix.push(`Conflit de fusion avec « ${b.name} » : à résoudre dans la PR (rebase sur la branche par défaut).`);
  for (const b of others) fix.push(`Branche « ${b.name} » non intégrée (${b.status}${b.detail ? ` : ${b.detail}` : ""}).`);
  if (!fatalError && integrated.length === 0) {
    if (conflicts.length || others.length) fix.push("Aucune branche n'a pu être intégrée.");
    else failed.push("Aucune branche à intégrer (toutes déjà dans la branche par défaut).");
  }
  if (integrated.length > 0 && !fatalError) {
    for (const key of ["install", "build", "start"]) {
      const step = steps[key];
      if (step && step.ok === false) failed.push(`Étape « ${key} » en échec${step.timedOut ? " (délai dépassé)" : ""}.`);
    }
    if (!failed.length && !smoke) failed.push("Le test de fumée n'a pas pu être exécuté.");
    if (smoke && !failed.length) {
      const fresh = (comparison?.newIssues ?? smoke.issues ?? []).filter((i) => i.level === "error");
      for (const g of groupIssues(fresh)) fix.push(`SEO : ${g.path}${otherPages(g)} — ${g.message}`);
      // Tout en 5xx ou redirigé, même des deux côtés : rien n'a été contrôlé.
      if (smoke.pages?.length > 0 && !smoke.pages.some((p) => p.status === 200 && p.analysis)) {
        (fix.length > 0 ? fix : failed).push("Aucune page sondée n'a rendu de HTML en 200 : rien n'a pu être contrôlé.");
      }
      const unchecked = comparison?.uncheckedNew ?? [];
      if (unchecked.length > 0) {
        const sample = unchecked.slice(0, 5).map(clip).join(", ");
        const reason = `Contrôle SEO incomplet : ${unchecked.length} lien(s) ou cible(s) nouveau(x) non vérifié(s) : ${sample}${unchecked.length > 5 ? "…" : ""}.`;
        (fix.length > 0 ? fix : failed).push(reason);
      }
    }
  }
  const reasons = [...failed, ...fix];
  if (failed.length) return { verdict: "FAILED", reasons };
  if (fix.length) return { verdict: "NEEDS_FIX", reasons };
  return { verdict: "READY_TO_MERGE", reasons: ["Toutes les branches sont intégrées, le site démarre et le test de fumée ne montre aucune nouvelle erreur."] };
}

const ICON = { integree: "OK", conflit: "CONFLIT", deja_a_jour: "déjà à jour", introuvable: "introuvable", erreur: "ERREUR" };
/**
 * Texte non fiable (titres de pages, journaux, noms, messages) inséré dans le Markdown d'un commentaire de PR :
 * balises HTML neutralisées (`<`, `>`), mentions et renvois GitHub désamorcés (`@`, `#`), pas de saut de ligne, pas de `|` qui casse un
 * tableau, et aucun lien cliquable : ni `[texte](adresse)`, ni adresse nue (`https://…`, `www.…`) que GitHub transformerait en lien.
 */
const MARKDOWN_ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", "@": "&#64;", "#": "&#35;", "[": "&#91;", "]": "&#93;", "\\": "&#92;", "`": "'", "|": "\\|" };
const neutralize = (s, chars) => String(s ?? "").replace(/[\r\n\u2028\u2029]+/g, " ").replace(chars, (c) => MARKDOWN_ENTITIES[c]);
const esc = (s) =>
  neutralize(s, /[&<>@#[\]\\`|]/g)
    .replace(/:\/\//g, "&#58;//")
    .replace(/www\./gi, (m) => `${m.slice(0, 3)}&#46;`);
const cell = esc;
/** Texte entre accents graves (chemin, commande) : GitHub n'y crée pas de lien et n'y décode pas les entités, seul le minimum est neutralisé. */
const code = (s) => neutralize(s, /[&<>@`|]/g);
/** Contenu d'un bloc de code ``` : une suite de trois accents graves ne doit pas pouvoir le refermer. */
const fenced = (s) => String(s ?? "").replace(/`{3,}/g, "'''");

/** Résumé Markdown en français, prêt à poster en commentaire de PR. */
export function renderMarkdown(r) {
  const L = [];
  const label = { READY_TO_MERGE: "PRÊT À FUSIONNER", NEEDS_FIX: "À CORRIGER", FAILED: "ÉCHEC" }[r.verdict] ?? r.verdict;
  L.push(`## Intégration et prévisualisation — ${label}`, "");
  L.push(`Branche d'intégration : \`${code(r.integrationBranch)}\` (depuis \`${code(r.defaultBranch)}\`${r.defaultSha ? ` @ ${String(r.defaultSha).slice(0, 7)}` : ""}).`);
  if (r.push?.done) L.push(`Poussée sur \`${r.remote}\` : oui.`);
  else if (r.push) L.push(`Poussée : non${r.push.reason ? ` (${esc(r.push.reason)})` : ""}.`);
  L.push("");
  if (r.reasons?.length) {
    L.push("### Verdict", "");
    for (const reason of r.reasons) L.push(`- ${esc(reason)}`);
    L.push("");
  }
  if (r.branches?.length) {
    L.push("### Branches", "", "| Branche | Résultat | Détail |", "|---|---|---|");
    for (const b of r.branches) L.push(`| \`${code(b.name)}\` | ${ICON[b.status] ?? b.status} | ${cell(b.detail)} |`);
    L.push("");
  }
  const stepRows = Object.values(r.steps ?? {}).filter(Boolean);
  if (stepRows.length) {
    L.push("### Construction et démarrage", "", "| Étape | Résultat | Durée | Commande |", "|---|---|---|---|");
    for (const s of stepRows) {
      const res = s.skipped ? "ignorée" : s.ok ? "OK" : s.timedOut ? "délai dépassé" : "ÉCHEC";
      L.push(`| ${cell(s.name)} | ${res} | ${s.durationMs != null ? `${(s.durationMs / 1000).toFixed(1)} s` : "—"} | ${s.command ? `\`${code(maskSecrets(s.command))}\`` : "—"} |`);
    }
    L.push("");
    for (const s of stepRows.filter((x) => x.ok === false && x.logExcerpt)) L.push(`<details><summary>Journal : ${cell(s.name)}</summary>`, "", "```", fenced(String(s.logExcerpt).slice(0, 3000)), "```", "", "</details>", "");
  }
  if (r.smoke) {
    L.push("### Test de fumée SEO", "");
    const ok = r.smoke.pages?.filter((p) => p.status === 200).length ?? 0;
    L.push(`${r.smoke.pages?.length ?? 0} page(s) testée(s), ${ok} en 200 ; ${r.smoke.errors ?? 0} erreur(s), ${r.smoke.warnings ?? 0} avertissement(s).`, "");
    const cmp = r.comparison;
    if (cmp?.hasBaseline) {
      const freshErrors = cmp.newIssues.filter((i) => i.level === "error").length;
      L.push(`Comparaison avec \`${r.defaultBranch}\` : ${cmp.newIssues.length} anomalie(s) nouvelle(s), ${cmp.existingIssues.length} déjà présente(s), ${cmp.fixedIssues.length} corrigée(s).${freshErrors > 0 ? ` Erreurs nouvelles : ${freshErrors}.` : ""}`, "");
      if (cmp.changes?.length) {
        L.push("| Page | Champ | Avant | Après |", "|---|---|---|---|");
        for (const c of cmp.changes.slice(0, 30)) L.push(`| \`${code(c.path)}\` | ${c.field} | ${cell(clip(c.before))} | ${cell(clip(c.after))} |`);
        L.push("");
      }
    } else if (r.baseline?.note) L.push(`Pas de comparaison avant/après : ${esc(r.baseline.note)}`, "");
    const list = groupIssues(cmp?.hasBaseline ? cmp.newIssues : r.smoke.issues ?? []);
    if (list.length) {
      L.push(cmp?.hasBaseline ? "Anomalies nouvelles :" : "Anomalies :", "");
      for (const i of list.slice(0, 40)) L.push(`- ${i.level === "error" ? "**erreur**" : "avertissement"} \`${code(i.path)}\`${otherPages(i)} — ${esc(i.message)}`);
      L.push("");
    }
  }
  if (r.preview?.keptRunning) L.push(`Site laissé en marche : ${r.preview.url} (PID ${r.preview.pid}), dossier \`${r.preview.worktree}\`.`, "");
  if (r.notes?.length) {
    L.push("### Notes", "");
    for (const n of r.notes) L.push(`- ${esc(n)}`);
    L.push("");
  }
  L.push(`_Généré par scripts/integration (${basename(r.repoDir ?? "")}), durée ${((r.durationMs ?? 0) / 1000).toFixed(0)} s._`);
  return L.join("\n");
}

/** Identifiant de dossier : « bkourouma/site » ou chemin → « site ». */
export const slugify = (s) => String(s ?? "site").replace(/\\/g, "/").split("/").filter(Boolean).pop()?.replace(/[^A-Za-z0-9_.-]+/g, "-").slice(0, 60) || "site";
