import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEFAULT_PROTECTED_PATHS } from "./types";
import { BUILTIN_PROTECTED_PATTERNS, findProtectedPathViolations, matchesGlob, normalizePath } from "./chemins-proteges";

const P = DEFAULT_PROTECTED_PATHS;
const viol = (files: Parameters<typeof findProtectedPathViolations>[0], patterns: readonly string[] = P) =>
  findProtectedPathViolations(files, patterns);

describe("normalizePath", () => {
  it("normalise les séparateurs, les points, la casse et les espaces finaux", () => {
    expect(normalizePath(".\\Src\\\\App/./x/")).toBe("src/app/x");
    expect(normalizePath("/a//b/../c")).toBe("a/c");
    expect(normalizePath("Dir /Fichier. ")).toBe("dir/fichier");
  });
  it("rend null pour les chemins non normalisables", () => {
    expect(normalizePath("")).toBeNull();
    expect(normalizePath("./")).toBeNull();
    expect(normalizePath("a\u0000b")).toBeNull();
    expect(normalizePath("a\nb")).toBeNull();
    expect(normalizePath("../x")).toBeNull();
    expect(normalizePath("a/../../x")).toBeNull();
    expect(normalizePath("a/.../b")).toBeNull();
  });
});

describe("matchesGlob", () => {
  it("gère *, ** et ?", () => {
    expect(matchesGlob("a/b.txt", "a/*.txt")).toBe(true);
    expect(matchesGlob("a/c/b.txt", "a/*.txt")).toBe(false);
    expect(matchesGlob("a/c/b.txt", "a/**")).toBe(true);
    expect(matchesGlob("a/b1", "a/b?")).toBe(true);
    expect(matchesGlob("a/b/c", "a/b?")).toBe(false);
  });
  it("traite **/ comme zéro ou plusieurs dossiers", () => {
    expect(matchesGlob("x", "**/x")).toBe(true);
    expect(matchesGlob("a/b/x", "**/x")).toBe(true);
    expect(matchesGlob("a/x/y", "a/**/y")).toBe(true);
    expect(matchesGlob("a/y", "a/**/y")).toBe(true);
    expect(matchesGlob("ax", "**/x")).toBe(false);
  });
  it("est insensible à la casse et échappe les caractères spéciaux", () => {
    expect(matchesGlob("DOCS/Readme.MD", "docs/readme.md")).toBe(true);
    expect(matchesGlob("docsXreadmeXmd", "docs.readme.md")).toBe(false);
    expect(matchesGlob("a(b)+c", "a(b)+c")).toBe(true);
    expect(matchesGlob("a/b", "[a]/b")).toBe(false);
  });
  it("un motif vide ne correspond à rien", () => {
    expect(matchesGlob("a", "")).toBe(false);
    expect(matchesGlob("a", "   ")).toBe(false);
  });
});

describe("motifs par défaut", () => {
  it("chaque motif compile et ne lève pas", () => {
    for (const pattern of P) {
      expect(() => matchesGlob("src/app/page.tsx", pattern), pattern).not.toThrow();
      expect(() => viol(["x/y.ts"], [pattern]), pattern).not.toThrow();
    }
  });

  const protegees = [
    // pages légales
    "src/app/mentions-legales/page.tsx", "src/app/confidentialite/page.tsx", "src/app/cgu/page.tsx", "src/app/cgv/page.tsx",
    "src/app/cookies/page.tsx", "src/app/privacy/page.tsx", "src/app/terms/page.tsx", "src/app/legal/index.tsx", "public/cgu.html",
    // prix et paiement
    "src/app/pricing/page.tsx", "src/app/tarifs/page.tsx", "src/app/prix/page.tsx", "src/app/checkout/page.tsx",
    "src/app/webhook/route.ts", "src/app/billing/page.tsx", "src/lib/pricing.ts",
    // formulaires, routes serveur
    "src/app/api/contact/route.ts", "src/components/formulaire-devis.tsx", "src/lib/contact-form.ts",
    // base de données
    "prisma/schema.prisma", "db/migrations/001.ts", "scripts/seed.sql",
    // secrets
    ".env", ".env.local", ".env.production", "certs/site.pem", "certs/site.key", "config/credentials.json", ".npmrc",
    // configuration
    ".github/workflows/x.yml", "Dockerfile", "docker-compose.yml", "deploy/run.sh", "conf/nginx.conf", "next.config.ts", "vercel.json",
    // dépendances
    "package.json", "package-lock.json", "pnpm-lock.yaml",
    // auth, middleware
    "src/middleware.ts", "src/proxy.ts", "src/app/auth/login/page.tsx",
    // consignes et règles
    "AGENTS.md", "CLAUDE.md", "knowledge.md", "docs/knowledge.md", "docs/seo/regles-editoriales.md", "docs/seo/regles-editoriales/x.md",
  ];
  it.each(protegees)("protège %s", (f) => {
    expect(viol([f])).toEqual([f]);
  });

  const libres = ["src/app/blog/mon-article/page.tsx", "src/components/Hero.tsx", "public/logo.svg", "README.md"];
  it.each(libres)("laisse passer %s", (f) => {
    expect(viol([f])).toEqual([]);
  });

  it("ne tient pas compte de la casse", () => {
    const f = ["SRC/App/Mentions-Legales/Page.tsx", ".ENV", "Package.JSON"];
    expect(viol(f)).toEqual(f);
  });

  it("gère les chemins Windows et le ./ initial", () => {
    const f = ["src\\app\\tarifs\\page.tsx", ".\\.env", "./package.json", "/.github/workflows/a.yml"];
    expect(viol(f)).toEqual(f);
    expect(viol(["./src/components/Hero.tsx", "public\\logo.svg"])).toEqual([]);
  });
});

describe("renommages, suppressions, traversée", () => {
  it("examine l'ancien nom et le nouveau", () => {
    expect(viol([{ path: "src/components/Hero.tsx", previousPath: "package.json" }])).toEqual(["package.json"]);
    expect(viol([{ path: "package.json", previousPath: "src/a.ts" }])).toEqual(["package.json"]);
    expect(viol([{ path: "docs/seo/rapports/p.json", previousPath: "package.json" }])).toEqual(["package.json"]);
    expect(viol([{ path: "src/a.ts", previousPath: null }])).toEqual([]);
  });
  it("accepte les chaînes de renommage", () => {
    expect(viol(["package.json -> src/p.json"])).toEqual(["package.json"]);
    expect(viol(["src/a.ts => .env"])).toEqual([".env"]);
    expect(viol(["src/a.ts -> src/b.ts"])).toEqual([]);
  });
  it("traite la suppression d'un fichier protégé comme une modification", () => {
    expect(viol([{ path: "src/app/cgv/page.tsx" }])).toEqual(["src/app/cgv/page.tsx"]);
  });
  it("refuse la traversée", () => {
    const f = ["docs/seo/rapports/../../.env", "docs/seo/rapports/../../../.github/x.yml", "docs/seo/rapports/../../../.env", "../x.ts"];
    expect(viol(f)).toEqual(f);
  });
  it("refuse les chemins non normalisables", () => {
    expect(viol(["", "a\u0000b.ts"])).toEqual(["", "a\u0000b.ts"]);
  });
});

describe("chemins toujours permis et motifs personnalisés", () => {
  it("permet les rapports même avec un motif voisin", () => {
    const f = "docs/seo/rapports/2026-10-31-etat-des-lieux.md";
    expect(viol([f], ["docs/**"])).toEqual([]);
    expect(viol([f])).toEqual([]);
    expect(viol([f, "docs/autre.md"], ["docs/**"])).toEqual(["docs/autre.md"]);
  });
  it("applique les motifs personnalisés, dont les dossiers parents", () => {
    expect(viol(["src/app/offres/page.tsx"], ["src/app/offres/**"])).toEqual(["src/app/offres/page.tsx"]);
    expect(viol(["src/app/offres/page.tsx"], ["**/offres"])).toEqual(["src/app/offres/page.tsx"]);
    expect(viol(["src/app/offres/page.tsx"], ["src/app/offres/"])).toEqual(["src/app/offres/page.tsx"]);
    expect(viol(["src/app/blog/a.tsx"], ["src/app/offres/**"])).toEqual([]);
  });
  it("ignore les motifs vides", () => {
    expect(viol(["src/a.ts"], ["", "   "])).toEqual([]);
  });
  it("accepte une liste d'autorisations personnalisée", () => {
    expect(findProtectedPathViolations(["package.json"], P, ["package.json"])).toEqual(["package.json"]);
    expect(findProtectedPathViolations(["docs/note.md"], ["docs/**"], ["docs/note.md"])).toEqual([]);
    expect(findProtectedPathViolations(["docs/note.md"], ["docs/**"], [])).toEqual(["docs/note.md"]);
  });
});

describe("entrée, doublons, ordre", () => {
  it("rend [] pour une entrée vide", () => {
    expect(viol([])).toEqual([]);
  });
  it("supprime les doublons et garde l'ordre d'apparition", () => {
    expect(viol(["z/.env", "src/ok.ts", "package.json", "z/.env", "package.json", ".github/a.yml"])).toEqual([
      "z/.env",
      "package.json",
      ".github/a.yml",
    ]);
  });
  it("rend les chemins tels que reçus", () => {
    expect(viol([".\\Package.JSON"])).toEqual([".\\Package.JSON"]);
  });
});

describe("performance", () => {
  it("traite un chemin de 5 000 caractères contre tous les motifs en moins de 500 ms", () => {
    const longs = [
      "a".repeat(5000),
      "a/".repeat(2500) + "x.ts",
      "ab/".repeat(1666) + "api".repeat(5),
      "x".repeat(2000) + "/" + "y*".repeat(1000),
    ];
    const t = Date.now();
    for (const f of longs) viol([f]);
    expect(Date.now() - t).toBeLessThan(500);
  });
});

const PROTEGES_PAR_LA_LISTE_INTEGREE = [
  ".claude/settings.json", "sub/.claude/x.json", ".mcp.json", "sub/.mcp.json", "CLAUDE.local.md", "docs/CLAUDE.local.md",
  "AGENTS.override.md", ".claude.json", "a/.claude.json", ".husky/pre-commit", "sub/.husky/pre-commit",
  ".github/workflows/x.yml", "sub/.github/workflows/x.yml", ".gitmodules", ".gitattributes",
  "src/app/mentions-legales/page.tsx", "src/app/legal-notice/x.tsx", "src/pay/stripe-webhook.ts",
  "src/app/politique-de-confidentialite/page.tsx", "src/app/rgpd/page.tsx", "src/app/donnees-personnelles/page.tsx",
  "src/app/conditions-generales/page.tsx", "src/app/disclaimer/page.tsx", "src/lib/paystack/client.ts",
  "src/lib/cinetpay.ts", "src/lib/flutterwave/x.ts", "src/lib/wave/x.ts", "src/lib/mobile-money/x.ts",
];

describe("liste intégrée, non retirable", () => {
  it.each(PROTEGES_PAR_LA_LISTE_INTEGREE)("protège %s même sans motifs ni autorisations", (f) => {
    expect(findProtectedPathViolations([f], [], [])).toEqual([f]);
    expect(findProtectedPathViolations([f], [])).toEqual([f]);
    expect(findProtectedPathViolations([f], ["rien/**"])).toEqual([f]);
  });
  it("est prioritaire sur les autorisations", () => {
    for (const f of PROTEGES_PAR_LA_LISTE_INTEGREE) {
      expect(findProtectedPathViolations([f], [], ["**"]), f).toEqual([f]);
    }
  });
  it("est exportée et non vide", () => {
    expect(BUILTIN_PROTECTED_PATTERNS.length).toBeGreaterThan(20);
  });
});

describe("autorisation restreinte aux rapports Markdown", () => {
  it("permet les rapports .md", () => {
    expect(viol(["docs/seo/rapports/x.md", "docs/seo/rapports/README.md", "docs/seo/rapports/2026-10-31-etat-des-lieux.md"])).toEqual([]);
    expect(viol(["DOCS/SEO/Rapports/X.MD"])).toEqual([]);
  });
  it.each([
    "docs/seo/rapports/cgu.md", "docs/seo/rapports/legal/x.md", "docs/seo/rapports/.env", "docs/seo/rapports/api/route.ts",
    "docs/seo/rapports/x.sql", "docs/seo/rapports/paiement.md", "docs/seo/rapports/.github/x.md",
  ])("interdit %s", (f) => {
    expect(viol([f])).toEqual([f]);
  });
  it("n'autorise pas un non-.md si un motif le protège", () => {
    expect(viol(["docs/seo/rapports/x.json"], ["**/*.json"])).toEqual(["docs/seo/rapports/x.json"]);
  });
});

describe("contournements de normalisation", () => {
  it("refuse « .. » et « . » suivis d'espaces", () => {
    const f = [
      "src/app/api/x/.. /.. /.. /.. /docs/seo/rapports/route.ts",
      "docs/seo/rapports/x/.. /.. /.. /.. /package.json",
      "docs/seo/rapports/. /x.md",
      "docs/seo/rapports/.. /../.env",
    ];
    expect(viol(f)).toEqual(f);
    for (const x of f) expect(normalizePath(x), x).toBeNull();
  });
  it("refuse la traversée qui remonte hors des rapports", () => {
    const f = ["docs/seo/rapports/../../../package.json", "docs/seo/rapports/../../src/app/api/x.ts", "docs/seo/rapports/../.env"];
    expect(viol(f)).toEqual(f);
  });
  it("protège package.json malgré casse, point ou espace final et séparateur Windows", () => {
    const f = ["PACKAGE.JSON", ".\\package.json", "package.json.", "package.json ", "package.json"];
    expect(viol(f)).toEqual(f);
  });
  it("traite les caractères pleine largeur comme leur équivalent ASCII", () => {
    expect(viol(["ｐackage.json"])).toEqual(["ｐackage.json"]);
    expect(viol(["src／app／mentions-legales／page.tsx"])).toHaveLength(1);
  });
  it("refuse les caractères invisibles (largeur nulle) et de contrôle", () => {
    const f = ["package​.json", "package.json​", "src/⁠x.ts", "a\u0007b.ts"];
    expect(viol(f)).toEqual(f);
  });
  it("refuse un segment qui se déguise en points avec une marque combinante", () => {
    expect(viol([".́./x.ts"])).toEqual([".́./x.ts"]);
  });
});

describe("accents", () => {
  const f = [
    "src/app/Mentions-Légales/page.tsx",
    "src/app/mentions-légales/page.tsx",
    "src/app/politique-de-confidentialité/page.tsx",
  ];
  it("protège malgré les accents (précomposés ou combinants)", () => {
    expect(viol(f, [])).toEqual(f);
    expect(viol(f)).toEqual(f);
  });
  it("matchesGlob est insensible aux accents des deux côtés", () => {
    expect(matchesGlob("src/Mentions-Légales/p.tsx", "**/mentions-legales/*")).toBe(true);
    expect(matchesGlob("src/mentions-legales/p.tsx", "**/mentions-légales/*")).toBe(true);
    expect(matchesGlob("src/mentions-légales/p.tsx", "**/mentions-legales/*")).toBe(true);
  });
  it("laisse libres les chemins sans rapport", () => {
    expect(viol(["src/app/blog/mon-article/page.tsx", "src/components/Hero.tsx", "docs/seo/rapports/x.md"], [])).toEqual([]);
  });
});

describe("entrées qui ne sont pas du texte", () => {
  it("les signale sans lever d'exception", () => {
    const bad = [null, undefined, 42, {}, { foo: "x" }, { path: 5 }, [], true] as unknown as string[];
    let out: string[] = [];
    expect(() => {
      out = viol(bad);
    }).not.toThrow();
    expect(out).toContain("[entrée invalide]");
    expect(out).toContain("42");
    expect(out.every((x) => x.length <= 200)).toBe(true);
  });
  it("signale un previousPath qui n'est ni texte, ni null, ni absent", () => {
    const entry = { path: "src/a.ts", previousPath: 7 } as unknown as { path: string };
    expect(viol([entry])).toEqual(["7"]);
    const obj = { path: "src/a.ts", previousPath: { x: 1 } } as unknown as { path: string };
    expect(viol([obj])).toEqual(["[entrée invalide]"]);
    expect(viol([{ path: "src/a.ts", previousPath: undefined }])).toEqual([]);
  });
  it("borne la représentation à 200 caractères", () => {
    const big = BigInt("9".repeat(500));
    const out = viol([big as unknown as string]);
    expect(out).toHaveLength(1);
    expect(out[0].length).toBeLessThanOrEqual(200);
  });
  it("tolère des listes de motifs ou d'entrées invalides", () => {
    expect(() => findProtectedPathViolations(null as unknown as string[], P)).not.toThrow();
    expect(() => findProtectedPathViolations(["a.ts"], null as unknown as string[], null as unknown as string[])).not.toThrow();
    expect(viol(["src/a.ts"], [null as unknown as string, 5 as unknown as string])).toEqual([]);
  });
});

describe("renommages vers et depuis les rapports", () => {
  it("examine les deux côtés, chaîne ou objet", () => {
    expect(viol([{ path: "docs/seo/rapports/new.md", previousPath: "package.json" }])).toEqual(["package.json"]);
    expect(viol([{ path: "package.json", previousPath: "docs/seo/rapports/new.md" }])).toEqual(["package.json"]);
    expect(viol(["docs/seo/rapports/new.md -> package.json"])).toEqual(["package.json"]);
    expect(viol(["a.md => package.json"])).toEqual(["package.json"]);
    expect(viol(["docs/seo/rapports/a.md -> docs/seo/rapports/b.md"])).toEqual([]);
    expect(viol(["docs/seo/rapports/a.md -> docs/seo/rapports/b.ts"], ["**/*.ts"])).toEqual(["docs/seo/rapports/b.ts"]);
  });
});

describe("fichier source", () => {
  it("ne contient ni octet NUL ni caractère de contrôle littéral (git doit le traiter comme du texte)", () => {
    const src = readFileSync(fileURLToPath(new URL("./chemins-proteges.ts", import.meta.url)), "utf8");
    expect(src.includes(String.fromCharCode(0))).toBe(false);
    expect(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(src)).toBe(false);
  });
})

describe("motifs intégrés à tous les niveaux (monorepo)", () => {
  const nested = [
    "apps/web/package.json", "packages/ui/package-lock.json", "apps/web/pnpm-lock.yaml", "apps/web/yarn.lock", "apps/web/bun.lock", "apps/web/bun.lockb",
    "apps/web/Dockerfile", "apps/web/Dockerfile.prod", "apps/web/docker-compose.yml", "apps/web/.env", "apps/web/.env.local", "apps/web/.env.example",
    "apps/web/next.config.ts", "apps/web/src/middleware.ts", "apps/web/src/proxy.ts", "apps/web/prisma/schema.prisma", "apps/web/db/migrations/001.ts",
    "apps/web/db/schema.sql", "apps/web/.npmrc", "apps/web/vercel.json", "apps/web/netlify.toml",
    "package.json", "Dockerfile", "src/proxy.ts", "db/dump.sql",
  ];
  for (const f of nested) {
    it(`protège ${f}, même sans motif fourni et malgré docs/seo/rapports`, () => {
      expect(findProtectedPathViolations([f], [])).toEqual([f]);
      expect(findProtectedPathViolations([{ path: "docs/seo/rapports/x.md", previousPath: f }], [])).toEqual([f]);
    });
  }
  it("la liste intégrée contient ces motifs et ne bloque pas les fichiers ordinaires d'un sous-dossier", () => {
    for (const p of ["**/package.json", "**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock", "**/bun.lock*", "**/Dockerfile*", "**/docker-compose*", "**/.env*", "**/next.config.*", "**/middleware.*", "**/proxy.ts", "**/prisma/**", "**/migrations/**", "**/*.sql", "**/.npmrc", "**/vercel.json", "**/netlify.toml"]) {
      expect(BUILTIN_PROTECTED_PATTERNS).toContain(p);
    }
    expect(findProtectedPathViolations(["apps/web/src/components/Hero.tsx", "apps/web/src/app/blog/article/page.tsx", "docs/seo/rapports/2026-11-02-etat-des-lieux.md"], [])).toEqual([]);
  });
});
;

describe("configuration serveur, scripts et fonctions : protégés à tous les niveaux", () => {
  const protectedFiles = [
    ".htaccess", "_redirects", "_headers", "wrangler.toml", "Makefile", ".gitattributes",
    "public/.htaccess", "public/_redirects", "public/_headers", "apps/site/Makefile", "apps/site/wrangler.toml", "apps/site/.gitattributes",
    "scripts/deploy.sh", "scripts/seo/build.mjs", "netlify/functions/contact.ts", "apps/site/netlify/functions/contact.ts",
    "functions/api/form.ts", "server/middleware/auth.ts", "apps/site/server/middleware/log.ts",
  ];
  for (const f of protectedFiles) {
    it(`protège ${f}, même sans motif fourni`, () => {
      expect(findProtectedPathViolations([f], [])).toEqual([f]);
    });
  }
  it("la liste intégrée contient ces motifs", () => {
    for (const p of ["**/.htaccess", "**/_redirects", "**/_headers", "**/wrangler.toml", "**/Makefile", "scripts/**", "**/netlify/functions/**", "functions/**", "**/server/middleware/**", "**/.gitattributes"]) {
      expect(BUILTIN_PROTECTED_PATTERNS).toContain(p);
    }
  });
  it("ne bloque aucun chemin courant d'un site Next", () => {
    const ok = [
      "src/app/page.tsx", "src/app/layout.tsx", "src/app/blog/page.tsx", "src/app/blog/mon-article/page.tsx", "src/app/services/seo/page.tsx",
      "content/blog/mon-article.md", "content/pages/a-propos.mdx", "public/images/hero.webp", "public/robots.txt", "public/sitemap.xml",
      "src/components/Hero.tsx", "src/lib/seo.ts", "README.md", "apps/site/src/app/page.tsx", "apps/site/content/blog/a.md",
      "src/app/script/page.tsx", "docs/scripts-et-outils.md", "src/app/functions-utiles/page.tsx",
    ];
    expect(findProtectedPathViolations(ok, [])).toEqual([]);
  });
});
