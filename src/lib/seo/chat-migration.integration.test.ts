import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Migration « chat_superviseur » (discussion avec le superviseur SEO) contre de VRAIES bases SQLite temporaires : caractère
 * additif (trois tables, sept index, une colonne facultative sur SeoAiSettings), absence de dérive, valeurs par défaut,
 * cascades, SetNull du site de la conversation, absence de clé étrangère sur le site d'un appel d'outil, unicité, et application
 * sur une base déjà remplie sans toucher une ligne existante.
 */

const MIGRATIONS = join(process.cwd(), "prisma", "migrations");
const PRISMA_CLI = join(process.cwd(), "node_modules/prisma/build/index.js");
const SCHEMA = join(process.cwd(), "prisma", "schema.prisma");
const NOM_MIGRATION = "chat_superviseur";
const MIGRATION_PRECEDENTE = "20261206090000_seo_mots_cles_lieux_multiples";
const NOUVELLES_TABLES = ["SeoChatConversation", "SeoChatMessage", "SeoChatToolCall"];
const toUrl = (file: string) => "file:" + file.split("\\").join("/");
const TS = "2026-12-12T00:00:00.000+00:00";

function dossierMigration(): string {
  const noms = readdirSync(MIGRATIONS).filter((n) => n.endsWith("_" + NOM_MIGRATION));
  expect(noms).toHaveLength(1);
  return noms[0]!;
}

function inserer(bdd: Database.Database, table: string, ligne: Record<string, string | number | null>): void {
  const cols = Object.keys(ligne);
  bdd
    .prepare(`INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`)
    .run(...Object.values(ligne));
}

function compter(bdd: Database.Database, table: string, ou = "1 = 1"): number {
  return (bdd.prepare(`SELECT count(*) n FROM "${table}" WHERE ${ou}`).get() as { n: number }).n;
}

function lire(bdd: Database.Database, table: string, ou: string): Record<string, unknown> {
  return bdd.prepare(`SELECT * FROM "${table}" WHERE ${ou}`).get() as Record<string, unknown>;
}

function creerSite(bdd: Database.Database, id: string): void {
  inserer(bdd, "Site", { id, name: id, domain: id + ".com", scopeValue: id + ".com", language: "fr", updatedAt: TS });
}

function creerConversation(bdd: Database.Database, id: string, siteId: string | null = null): void {
  inserer(bdd, "SeoChatConversation", { id, siteId, updatedAt: TS });
}

function creerMessage(bdd: Database.Database, id: string, conversationId: string, role = "ASSISTANT"): void {
  inserer(bdd, "SeoChatMessage", { id, conversationId, role });
}

function creerAppel(bdd: Database.Database, id: string, messageId: string, conversationId: string, callId = id, siteId: string | null = null): void {
  inserer(bdd, "SeoChatToolCall", { id, messageId, conversationId, callId, toolName: "lire_positions", kind: "LECTURE", status: "EN_COURS", siteId });
}

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "mc-chatmig-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("la migration est additive", () => {
  it("trie après la migration des mots-clés par lieux multiples", () => {
    expect(dossierMigration() > MIGRATION_PRECEDENTE).toBe(true);
  });

  it("ne contient que trois CREATE TABLE, sept index dont un unique et un ADD COLUMN facultatif, sans DROP", () => {
    const sql = readFileSync(join(MIGRATIONS, dossierMigration(), "migration.sql"), "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((l) => !l.trim().startsWith("--"))
      .join("\n");
    expect(code).not.toMatch(/\bDROP\b/i);
    expect(code).not.toMatch(/\bPRAGMA\b/i);
    expect(code).not.toMatch(/\bRENAME\b/i);
    expect(code.replace(/ON (DELETE|UPDATE) (CASCADE|SET NULL|RESTRICT)/gi, "")).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);

    const alters = [...code.matchAll(/ALTER TABLE "(\w+)" ADD COLUMN "(\w+)" (\w+)/g)];
    expect(alters.map((m) => [m[1], m[2]])).toEqual([["SeoAiSettings", "chatMonthlyCapUsd"]]);
    expect(code.match(/\bALTER\b/gi)).toHaveLength(1);
    // Colonne facultative : ni NOT NULL ni DEFAULT sur l'ajout.
    for (const l of code.split("\n").filter((x) => /^ALTER TABLE/.test(x))) expect(l).not.toMatch(/NOT NULL|DEFAULT/i);

    const creees = [...code.matchAll(/CREATE TABLE "(\w+)"/g)].map((m) => m[1]!).sort();
    expect(creees).toEqual(NOUVELLES_TABLES);
    const indexes = [...code.matchAll(/CREATE (UNIQUE )?INDEX "\w+" ON "(\w+)"/g)];
    expect(indexes).toHaveLength(7);
    expect(indexes.filter((m) => m[1])).toHaveLength(1);
    for (const m of indexes) expect(NOUVELLES_TABLES).toContain(m[2]);
    for (const m of code.matchAll(/REFERENCES "(\w+)"/g)) expect(["Site", "SeoChatConversation", "SeoChatMessage"]).toContain(m[1]);
  });
});

describe("base neuve : migrate deploy + SQL direct", () => {
  let url: string;
  let bdd: Database.Database;

  beforeAll(() => {
    const fichier = join(dir, "neuve.db");
    url = toUrl(fichier);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
    bdd = new Database(fichier);
    bdd.pragma("foreign_keys = ON");
  }, 90_000);

  afterAll(() => {
    bdd?.close();
  });

  it("l'état des migrations ne dérive pas de schema.prisma", () => {
    const sortie = execFileSync(
      process.execPath,
      [PRISMA_CLI, "migrate", "diff", "--from-migrations", "prisma/migrations", "--to-schema", "prisma/schema.prisma", "--exit-code"],
      { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" },
    ).toString();
    expect(sortie).toContain("No difference detected");
  }, 90_000);

  it("ajoute la colonne facultative chatMonthlyCapUsd, vide par défaut", () => {
    const infos = bdd.pragma('table_info("SeoAiSettings")') as { name: string; type: string; notnull: number; dflt_value: string | null }[];
    const info = infos.find((i) => i.name === "chatMonthlyCapUsd");
    expect(info).toBeDefined();
    expect(info!.type).toBe("REAL");
    expect(info!.notnull).toBe(0);
    expect(info!.dflt_value).toBeNull();
    inserer(bdd, "SeoAiSettings", { id: 1, updatedAt: TS });
    expect(lire(bdd, "SeoAiSettings", `"id" = 1`)).toMatchObject({ monthlyCapUsd: 30, chatMonthlyCapUsd: null });
  });

  it("applique les valeurs par défaut d'une conversation, d'un message et d'un appel d'outil", () => {
    creerConversation(bdd, "cv-def");
    const cv = lire(bdd, "SeoChatConversation", `"id" = 'cv-def'`);
    expect(cv).toMatchObject({ title: "Nouvelle discussion", siteId: null, archivedAt: null, lastMessageAt: null });
    expect(typeof cv.createdAt).toBe("string");
    expect(cv.createdAt).toBeTruthy();

    creerMessage(bdd, "m-def", "cv-def");
    const m = lire(bdd, "SeoChatMessage", `"id" = 'm-def'`);
    expect(m).toMatchObject({
      content: "", status: "TERMINE", model: null, inputTokens: 0, outputTokens: 0, costUsd: 0, errorMessage: null, finishedAt: null,
    });
    expect(typeof m.createdAt).toBe("string");

    creerAppel(bdd, "tc-def", "m-def", "cv-def");
    const t = lire(bdd, "SeoChatToolCall", `"id" = 'tc-def'`);
    expect(t).toMatchObject({
      inputsJson: "{}", summary: "", rank: 0, resultJson: null, errorCode: null, errorMessage: null, estimatedCostUsd: null,
      confirmedCostCapUsd: null, actualCostUsd: null, siteId: null, confirmedAt: null, finishedAt: null,
    });
    expect(typeof t.createdAt).toBe("string");
  });

  it("refuse un message sans conversation et un appel sans message ni conversation", () => {
    expect(() => creerMessage(bdd, "m-orph", "inconnue")).toThrow(/FOREIGN KEY|constraint/i);
    creerConversation(bdd, "cv-fk");
    creerMessage(bdd, "m-fk", "cv-fk");
    expect(() => creerAppel(bdd, "tc-orph", "inconnu", "cv-fk")).toThrow(/FOREIGN KEY|constraint/i);
    expect(() => creerAppel(bdd, "tc-orph2", "m-fk", "inconnue")).toThrow(/FOREIGN KEY|constraint/i);
    expect(() => creerConversation(bdd, "cv-site-inconnu", "site-inconnu")).toThrow(/FOREIGN KEY|constraint/i);
  });

  it("garantit l'unicité (message, identifiant d'appel du modèle)", () => {
    creerConversation(bdd, "cv-uni");
    creerMessage(bdd, "m-uni-a", "cv-uni");
    creerMessage(bdd, "m-uni-b", "cv-uni");
    creerAppel(bdd, "u1", "m-uni-a", "cv-uni", "call_1");
    creerAppel(bdd, "u2", "m-uni-b", "cv-uni", "call_1");
    expect(() => creerAppel(bdd, "u3", "m-uni-a", "cv-uni", "call_1")).toThrow(/UNIQUE|constraint/i);
    creerAppel(bdd, "u4", "m-uni-a", "cv-uni", "call_2");
    expect(compter(bdd, "SeoChatToolCall", `"messageId" = 'm-uni-a'`)).toBe(2);
    const index = bdd.pragma('index_list("SeoChatToolCall")') as { name: string; unique: number }[];
    expect(index.find((i) => i.name === "SeoChatToolCall_messageId_callId_key")?.unique).toBe(1);
  });

  it("crée l'index (conversation, date, id) des messages", () => {
    const index = bdd.pragma('index_list("SeoChatMessage")') as { name: string; unique: number }[];
    const nom = "SeoChatMessage_conversationId_createdAt_id_idx";
    expect(index.map((i) => i.name)).toContain(nom);
    expect(index.find((i) => i.name === nom)?.unique).toBe(0);
    const colonnes = (bdd.pragma(`index_info("${nom}")`) as { name: string }[]).map((c) => c.name);
    expect(colonnes).toEqual(["conversationId", "createdAt", "id"]);
  });

  it("supprimer une conversation emporte ses messages et ses appels, sans toucher les autres", () => {
    for (const c of ["cc-a", "cc-b"]) {
      creerConversation(bdd, c);
      creerMessage(bdd, c + "-m", c);
      creerAppel(bdd, c + "-t", c + "-m", c);
    }
    bdd.prepare('DELETE FROM "SeoChatConversation" WHERE "id" = ?').run("cc-a");
    expect(compter(bdd, "SeoChatMessage", `"conversationId" = 'cc-a'`)).toBe(0);
    expect(compter(bdd, "SeoChatToolCall", `"conversationId" = 'cc-a'`)).toBe(0);
    expect(compter(bdd, "SeoChatMessage", `"conversationId" = 'cc-b'`)).toBe(1);
    expect(compter(bdd, "SeoChatToolCall", `"conversationId" = 'cc-b'`)).toBe(1);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("supprimer un message emporte ses appels", () => {
    creerConversation(bdd, "cm");
    creerMessage(bdd, "cm-1", "cm");
    creerMessage(bdd, "cm-2", "cm");
    creerAppel(bdd, "cm-t1", "cm-1", "cm");
    creerAppel(bdd, "cm-t2", "cm-1", "cm", "autre");
    creerAppel(bdd, "cm-t3", "cm-2", "cm");
    bdd.prepare('DELETE FROM "SeoChatMessage" WHERE "id" = ?').run("cm-1");
    expect(compter(bdd, "SeoChatToolCall", `"messageId" = 'cm-1'`)).toBe(0);
    expect(compter(bdd, "SeoChatToolCall", `"messageId" = 'cm-2'`)).toBe(1);
    expect(compter(bdd, "SeoChatConversation", `"id" = 'cm'`)).toBe(1);
  });

  it("supprimer un site met le site de la conversation à NULL sans supprimer la conversation ni ses messages", () => {
    creerSite(bdd, "site-sn");
    creerConversation(bdd, "cv-sn", "site-sn");
    creerMessage(bdd, "m-sn", "cv-sn");
    expect(lire(bdd, "SeoChatConversation", `"id" = 'cv-sn'`).siteId).toBe("site-sn");
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("site-sn");
    expect(compter(bdd, "SeoChatConversation", `"id" = 'cv-sn'`)).toBe(1);
    expect(lire(bdd, "SeoChatConversation", `"id" = 'cv-sn'`).siteId).toBeNull();
    expect(compter(bdd, "SeoChatMessage", `"id" = 'm-sn'`)).toBe(1);
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });

  it("le site d'un appel d'outil n'a pas de clé étrangère : identifiant inexistant accepté, appel conservé à la suppression du site", () => {
    const fks = bdd.pragma('foreign_key_list("SeoChatToolCall")') as { from: string; table: string }[];
    expect(fks.map((f) => f.from).sort()).toEqual(["conversationId", "messageId"]);
    creerConversation(bdd, "cv-ts");
    creerMessage(bdd, "m-ts", "cv-ts");
    creerAppel(bdd, "tc-inexistant", "m-ts", "cv-ts", "c1", "site-qui-n-existe-pas");
    expect(lire(bdd, "SeoChatToolCall", `"id" = 'tc-inexistant'`).siteId).toBe("site-qui-n-existe-pas");

    creerSite(bdd, "site-audit");
    creerAppel(bdd, "tc-audit", "m-ts", "cv-ts", "c2", "site-audit");
    bdd.prepare('DELETE FROM "Site" WHERE "id" = ?').run("site-audit");
    expect(lire(bdd, "SeoChatToolCall", `"id" = 'tc-audit'`).siteId).toBe("site-audit");
    expect(bdd.pragma("foreign_key_check")).toEqual([]);
  });
});

describe("base remplie : la migration ne touche aucune donnée existante", () => {
  const dossiers = readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  function tables(bdd: Database.Database): string[] {
    const lignes = bdd
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations' ORDER BY name`)
      .all() as { name: string }[];
    return lignes.map((t) => t.name);
  }

  function colonnes(bdd: Database.Database, table: string): string[] {
    return (bdd.pragma(`table_info("${table}")`) as { name: string }[]).map((c) => c.name);
  }

  /** Lignes de chaque table, restreintes aux colonnes données (SeoAiSettings gagne une colonne : on compare les anciennes). */
  function instantane(bdd: Database.Database, cols: Record<string, string[]>): Record<string, Record<string, unknown>[]> {
    return Object.fromEntries(
      Object.entries(cols).map(([n, c]) => [n, bdd.prepare(`SELECT ${c.map((x) => `"${x}"`).join(",")} FROM "${n}" ORDER BY rowid`).all() as Record<string, unknown>[]]),
    );
  }

  it("conserve intactes toutes les lignes préexistantes et laisse une base saine", () => {
    const cible = dossierMigration();
    const projet = join(dir, "projet-rempli");
    const copie = join(projet, "migrations");
    mkdirSync(copie, { recursive: true });
    for (const d of dossiers.filter((x) => x < cible)) cpSync(join(MIGRATIONS, d), join(copie, d), { recursive: true });
    cpSync(join(MIGRATIONS, "migration_lock.toml"), join(copie, "migration_lock.toml"));
    const fichier = join(dir, "remplie.db");
    const url = toUrl(fichier);
    const config = join(projet, "prisma.config.mjs");
    writeFileSync(config, `export default { schema: ${JSON.stringify(SCHEMA)}, migrations: { path: ${JSON.stringify(copie)} }, datasource: { url: ${JSON.stringify(url)} } };\n`);
    execFileSync(process.execPath, [PRISMA_CLI, "migrate", "deploy", "--config", config], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });

    const bdd = new Database(fichier);
    try {
      bdd.pragma("foreign_keys = ON");
      const anciennes = tables(bdd);
      for (const t of NOUVELLES_TABLES) expect(anciennes).not.toContain(t);
      const anciennesColonnes = Object.fromEntries(anciennes.map((t) => [t, colonnes(bdd, t)]));
      expect(anciennesColonnes.SeoAiSettings).not.toContain("chatMonthlyCapUsd");

      creerSite(bdd, "siteA");
      inserer(bdd, "SeoWritingDocument", { id: "docA", siteId: "siteA", siteDomain: "siteA.com", keyword: "agence seo", title: "Titre", content: "<p>Texte</p>", status: "VALIDATED", updatedAt: TS });
      inserer(bdd, "SeoAiSettings", { id: 1, monthlyCapUsd: 12, updatedAt: TS });

      const avant = instantane(bdd, anciennesColonnes);
      for (const t of ["Site", "SeoWritingDocument", "SeoAiSettings"]) expect(avant[t]!.length).toBeGreaterThan(0);

      bdd.exec(readFileSync(join(MIGRATIONS, cible, "migration.sql"), "utf8"));

      const apres = tables(bdd);
      expect(apres.filter((t) => !anciennes.includes(t)).sort()).toEqual(NOUVELLES_TABLES);
      for (const t of NOUVELLES_TABLES) expect(compter(bdd, t)).toBe(0);
      // Aucune ligne existante n'a bougé ; seule SeoAiSettings gagne sa colonne, vide sur la ligne existante.
      expect(instantane(bdd, anciennesColonnes)).toEqual(avant);
      for (const t of anciennes.filter((x) => x !== "SeoAiSettings")) expect(colonnes(bdd, t)).toEqual(anciennesColonnes[t]);
      expect(colonnes(bdd, "SeoAiSettings").filter((c) => !anciennesColonnes.SeoAiSettings!.includes(c))).toEqual(["chatMonthlyCapUsd"]);
      expect(lire(bdd, "SeoAiSettings", `"id" = 1`)).toMatchObject({ monthlyCapUsd: 12, chatMonthlyCapUsd: null });

      expect(bdd.pragma("foreign_key_check")).toEqual([]);
      expect(bdd.pragma("integrity_check")).toEqual([{ integrity_check: "ok" }]);

      creerConversation(bdd, "cvA", "siteA");
      creerMessage(bdd, "mA", "cvA");
      creerAppel(bdd, "tA", "mA", "cvA");
      expect(bdd.pragma("foreign_key_check")).toEqual([]);
    } finally {
      bdd.close();
    }
  }, 90_000);
});
