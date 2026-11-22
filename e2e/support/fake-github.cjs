// Faux GitHub local pour les tests e2e : ne répond QU'AUX routes réellement appelées par le parcours
// « créer un blog par mot-clé » (superviseur SEO) : branche par défaut, ref, arbre du dépôt, lecture de fichiers.
// Écoute 127.0.0.1 sur le port passé en argument 1. Toute autre route répond 404 JSON et est journalisée.
// Dépôt connu : bkourouma/immotopia_website_v2 (quelques articles dans src/lib/blog.ts). Tout autre dépôt : 404.
const http = require("node:http");
const { createHash } = require("node:crypto");

const port = Number(process.argv[2]);
if (!Number.isInteger(port) || port < 1) {
  console.error("[fake-github] usage : node fake-github.cjs <port>");
  process.exit(1);
}

const sha1 = (text) => createHash("sha1").update(text).digest("hex");

const BLOG_TS = `export interface BlogPost {
  slug: string;
  title: string;
  description: string;
  publishedAt: string;
  tags: string[];
}

export const posts: BlogPost[] = [
  {
    slug: "modele-quittance-de-loyer-abidjan",
    title: "Modèle de quittance de loyer à Abidjan",
    description: "Un modèle de quittance de loyer conforme, à remettre chaque mois à votre locataire.",
    publishedAt: "2026-09-02",
    tags: ["quittance", "loyer"],
  },
  {
    slug: "gerer-les-loyers-impayes",
    title: "Gérer les loyers impayés sans conflit",
    description: "Les étapes pour relancer un locataire et sécuriser votre revenu locatif.",
    publishedAt: "2026-09-16",
    tags: ["impayés", "gestion locative"],
  },
  {
    slug: "etat-des-lieux-d-entree",
    title: "Réussir l'état des lieux d'entrée",
    description: "La checklist d'un état des lieux d'entrée complet, avec photos datées.",
    publishedAt: "2026-10-07",
    tags: ["état des lieux"],
  },
];
`;

// Dépôts connus : chemin -> contenu.
const REPOS = {
  "bkourouma/immotopia_website_v2": {
    defaultBranch: "main",
    files: {
      "package.json": '{ "name": "immotopia-website", "private": true }\n',
      "src/app/page.tsx": "export default function Page() {\n  return <main>ImmoTopia</main>;\n}\n",
      "src/app/blog/[slug]/page.tsx": "export default function Article() {\n  return <article />;\n}\n",
      "src/lib/blog.ts": BLOG_TS,
    },
  },
};
for (const [fullName, repo] of Object.entries(REPOS)) {
  repo.headSha = sha1(`commit:${fullName}`);
  repo.treeSha = sha1(`tree:${fullName}`);
  repo.blobs = Object.fromEntries(Object.entries(repo.files).map(([p, c]) => [p, { sha: sha1(`blob:${p}:${c}`), size: Buffer.byteLength(c) }]));
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(text) });
  res.end(text);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const route = `${req.method} ${url.pathname}${url.search}`;
  const reponse = (status, body) => {
    console.log(`[fake-github] ${status} ${route}`);
    send(res, status, body);
  };
  if (req.method === "GET" && url.pathname === "/__pret") return reponse(200, { ok: true });

  const m = url.pathname.match(/^\/repos\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(\/.*)?$/);
  if (req.method !== "GET" || !m) return reponse(404, { message: "Not Found" });
  const repo = REPOS[m[1]];
  const rest = m[2] ?? "";
  if (!repo) return reponse(404, { message: "Not Found" });

  if (rest === "") {
    return reponse(200, { full_name: m[1], default_branch: repo.defaultBranch, private: true });
  }
  if (rest === `/git/ref/heads/${repo.defaultBranch}`) {
    return reponse(200, {
      ref: `refs/heads/${repo.defaultBranch}`,
      object: { sha: repo.headSha, type: "commit" },
    });
  }
  if (rest === `/git/trees/${repo.headSha}` && url.searchParams.get("recursive") === "1") {
    return reponse(200, {
      sha: repo.headSha,
      truncated: false,
      tree: Object.entries(repo.blobs).map(([path, b]) => ({ path, mode: "100644", type: "blob", sha: b.sha, size: b.size })),
    });
  }
  const c = rest.match(/^\/contents\/(.+)$/);
  if (c && url.searchParams.get("ref") === repo.headSha) {
    const path = decodeURIComponent(c[1]);
    const content = repo.files[path];
    if (content === undefined) return reponse(404, { message: "Not Found" });
    return reponse(200, {
      type: "file",
      encoding: "base64",
      name: path.split("/").pop(),
      path,
      sha: repo.blobs[path].sha,
      size: repo.blobs[path].size,
      content: Buffer.from(content, "utf8").toString("base64"),
    });
  }
  return reponse(404, { message: "Not Found" });
});

server.listen(port, "127.0.0.1", () => console.log(`[fake-github] à l'écoute sur http://127.0.0.1:${port}`));
const arret = () => server.close(() => process.exit(0));
process.on("SIGTERM", arret);
process.on("SIGINT", arret);
