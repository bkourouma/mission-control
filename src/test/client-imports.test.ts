/**
 * Frontière client / serveur de TOUS les modules `"use client"` de `src/components/**` et `src/app/**`.
 * Voir `client-imports.ts` pour la logique ; ici : le parcours réel, la liste d'exceptions et la preuve de détection.
 */
import { describe, expect, it } from "vitest";
import { join, resolve } from "node:path";
import { clientModules, diskReader, findViolations, listSources, memoryReader, SRC } from "./client-imports";

/**
 * Violations connues, à corriger par le lot propriétaire (chaîne complète « module client → … → cible »).
 * Chaque entrée doit rester d'actualité : une exception qui ne se produit plus fait échouer le test, pour forcer son retrait.
 */
const KNOWN_VIOLATIONS: string[] = [];

describe("frontière client / serveur (components + app)", () => {
  const reader = diskReader();
  const files = [...listSources(join(SRC, "components")), ...listSources(join(SRC, "app"))];
  const clients = clientModules(files, reader);

  it("repère les modules client des deux arborescences", () => {
    expect(clients.length).toBeGreaterThan(20);
    expect(clients.some((f) => f.replace(/\\/g, "/").includes("/components/seo/writing/editor-screen.tsx"))).toBe(true);
  });

  it("aucun module client n'atteint un module réservé au serveur (hors exceptions connues)", () => {
    const violations = findViolations(clients, { reader });
    const unexpected = violations.filter((v) => !KNOWN_VIOLATIONS.includes(v));
    expect(unexpected, `Violations (module client → … → cible) :\n${unexpected.join("\n")}`).toEqual([]);
    const stale = KNOWN_VIOLATIONS.filter((v) => !violations.includes(v));
    expect(stale, `Exceptions périmées à retirer :\n${stale.join("\n")}`).toEqual([]);
  }, 60_000); // parcours de tout le dépôt : quelques secondes d'ordinaire, marge pour une machine chargée
});

describe("détecteur (mini-graphe synthétique)", () => {
  const src = resolve("/virtual/src");
  const at = (p: string) => join(src, p);
  const graph = memoryReader({
    [at("components/a.tsx")]: `"use client";\nimport { x } from "@/lib/util";\nexport const A = x;`,
    [at("components/safe.tsx")]: `"use client";\nimport type { T } from "@/lib/db";\nimport { y } from "./helper";\nexport const S = y;`,
    [at("components/helper.ts")]: `export const y = 1;`,
    [at("components/lazy.tsx")]: `"use client";\nexport const load = () => import("node:fs");`,
    [at("components/req.tsx")]: `"use client";
const d = require("@/lib/store");
const m = require('nodemailer');
export { d, m };`,
    [at("lib/util.ts")]: `import { q } from "./store";\nexport const x = q;`,
    [at("lib/store.ts")]: `import { db } from "@/lib/db";\nexport const q = db;`,
    [at("lib/db.ts")]: `export const db = {};`,
  });

  it("signale un module client qui importe indirectement lib/db avec la chaîne complète", () => {
    expect(findViolations([at("components/a.tsx")], { reader: graph, src })).toEqual(["components/a.tsx → lib/util.ts → lib/store.ts → lib/db.ts"]);
  });

  it("ignore les imports de types et signale les imports dynamiques de modules node", () => {
    expect(findViolations([at("components/safe.tsx")], { reader: graph, src })).toEqual([]);
    expect(findViolations([at("components/lazy.tsx")], { reader: graph, src })).toEqual(["components/lazy.tsx → node:fs"]);
  });

  it("suit aussi require() et les paquets serveur du dépôt", () => {
    expect(findViolations([at("components/req.tsx")], { reader: graph, src }).sort()).toEqual(["components/req.tsx → lib/store.ts → lib/db.ts", "components/req.tsx → nodemailer"].sort());
  });

  it("ne retient comme modules client que ceux dont la directive est la première instruction", () => {
    const g = memoryReader({ a: `"use client";`, b: `import x from "y";\n"use client";`, c: `// note\n'use client'` });
    expect(clientModules(["a", "b", "c"], g)).toEqual(["a", "c"]);
  });
});
