#!/usr/bin/env node
/**
 * Prépare une base SQLite TEMPORAIRE pour la recette du chat (jamais la base de production).
 *
 *   node scripts/chat-recette/preparer-base.mjs [--sortie <fichier.db>] [--ecraser]
 *
 * 1. crée le fichier (défaut : <dossier temporaire>/mc-chat-recette/recette.db) puis `prisma migrate deploy` dessus ;
 * 2. y insère 2 sites (identifiants fixes), des mots-clés suivis, des tâches SEO, 1 projet et des cartes kanban, et la ligne
 *    de réglages IA (plafond du chat 5 $, plafond global 30 $) ;
 * 3. affiche un JSON : `databaseUrl` à poser dans DATABASE_URL, identifiants des sites, tâches et cartes.
 * Refuse : un fichier dans le dépôt, un fichier existant sans --ecraser, un nom qui ressemble à la base réelle.
 * L'application n'a pas de compte utilisateur en base : l'accès se règle par DASHBOARD_PASSWORD (voir README-recette.md).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const IDS = {
  sites: [
    { id: "recette-site-a", nom: "Recette Immo", domaine: "recette-immo.test" },
    { id: "recette-site-b", nom: "Recette Clinique", domaine: "recette-clinique.test" },
  ],
  projet: "recette-projet",
};

const enFichierUrl = (chemin) => `file:${chemin.split("\\").join("/")}`;

export function choisirSortie(argv, { tmp = tmpdir(), racine = RACINE } = {}) {
  const i = argv.indexOf("--sortie");
  const fichier = resolve(i >= 0 ? (argv[i + 1] ?? "") : join(tmp, "mc-chat-recette", "recette.db"));
  if (i >= 0 && !argv[i + 1]) throw new Error("--sortie demande un chemin");
  const rel = relative(racine, fichier);
  if (rel !== "" && !rel.startsWith("..") && !isAbsolute(rel)) throw new Error("Refusé : la base de recette doit être HORS du dépôt.");
  if (/mission-control/i.test(basename(fichier))) throw new Error("Refusé : ce nom ressemble à la base réelle (mission-control).");
  if (!fichier.endsWith(".db")) throw new Error("Le fichier doit se terminer par .db");
  return fichier;
}

export function migrer(fichier) {
  execFileSync(process.execPath, [join(RACINE, "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], {
    cwd: RACINE,
    env: { ...process.env, DATABASE_URL: enFichierUrl(fichier) },
    stdio: "pipe",
  });
}

export function semer(fichier) {
  const Database = createRequire(join(RACINE, "package.json"))("better-sqlite3");
  const db = new Database(fichier);
  const iso = (jours = 0) => new Date(Date.now() + jours * 86_400_000).toISOString();
  const maintenant = iso();
  const sites = IDS.sites.map((s) => ({ ...s }));
  const motsCles = [];
  const taches = [];
  const cartes = [];
  try {
    db.pragma("foreign_keys = ON");
    db.transaction(() => {
      const insSite = db.prepare(
        "INSERT INTO Site (id, name, domain, scopeValue, country, language, city, createdAt, updatedAt) VALUES (@id, @nom, @domaine, @domaine, 'ci', 'fr', 'Abidjan', @maintenant, @maintenant)",
      );
      for (const s of sites) insSite.run({ ...s, maintenant });

      const insMot = db.prepare(
        "INSERT INTO SeoKeyword (id, siteId, seoSiteId, siteDomain, query, status, source, createdAt, updatedAt) VALUES (@id, @site, @site, @domaine, @query, @status, 'manual', @maintenant, @maintenant)",
      );
      const requetes = {
        "recette-site-a": ["appartement à vendre abidjan", "location villa cocody", "agence immobilière abidjan", "syndic de copropriété abidjan", "terrain à vendre bingerville"],
        "recette-site-b": ["clinique abidjan", "médecin généraliste cocody", "prise de rendez-vous médecin", "logiciel de gestion de clinique"],
      };
      for (const s of sites) {
        requetes[s.id].forEach((query, n) => {
          const mot = { id: `recette-mot-${s.id.slice(-1)}-${n + 1}`, site: s.id, domaine: s.domaine, query, status: n < 4 ? "TRACKED" : "PROPOSED", maintenant };
          insMot.run(mot);
          motsCles.push({ id: mot.id, siteId: s.id, requete: query, statut: mot.status });
        });
      }

      const insTache = db.prepare(
        "INSERT INTO SeoTask (id, siteId, title, description, type, priority, status, sourceKind, dueDate, createdAt, updatedAt) VALUES (@id, @site, @titre, @description, 'other', @priorite, @statut, 'manual', @echeance, @maintenant, @maintenant)",
      );
      const defTaches = [
        { site: "recette-site-a", titre: "Réécrire la page d'accueil", description: "Tâche de recette (à supprimer pendant le test).", priorite: "HIGH", statut: "TODO" },
        { site: "recette-site-a", titre: "Ajouter les balises title manquantes", description: "Tâche de recette.", priorite: "NORMAL", statut: "DOING" },
        { site: "recette-site-a", titre: "Corriger les liens cassés", description: "Tâche de recette.", priorite: "LOW", statut: "TODO" },
        { site: "recette-site-b", titre: "Publier l'article sur la prise de rendez-vous", description: "Tâche de recette.", priorite: "NORMAL", statut: "TODO" },
      ];
      defTaches.forEach((t, n) => {
        const tache = { ...t, id: `recette-tache-${n + 1}`, echeance: new Date(Date.now() + (n + 3) * 86_400_000).toISOString().slice(0, 10), maintenant };
        insTache.run(tache);
        taches.push({ id: tache.id, siteId: t.site, titre: t.titre, statut: t.statut });
      });

      db.prepare("INSERT INTO Project (id, name, description, createdAt, updatedAt) VALUES (@id, 'Projet de recette', 'Projet pour tester les cartes kanban.', @maintenant, @maintenant)").run({ id: IDS.projet, maintenant });
      const insCarte = db.prepare("INSERT INTO Milestone (id, projectId, title, status, position, createdAt, updatedAt) VALUES (@id, @projet, @titre, @statut, @position, @maintenant, @maintenant)");
      ["TODO", "TODO", "DOING"].forEach((statut, n) => {
        const carte = { id: `recette-carte-${n + 1}`, projet: IDS.projet, titre: `Carte de recette ${n + 1}`, statut, position: n, maintenant };
        insCarte.run(carte);
        cartes.push({ id: carte.id, titre: carte.titre, statut });
      });

      // Réglages IA : le plafond du chat (5 $) est celui que lit le budget ; sans ligne, les valeurs par défaut du code s'appliquent.
      db.prepare("INSERT INTO SeoAiSettings (id, monthlyCapUsd, chatMonthlyCapUsd, updatedAt) VALUES (1, 30, 5, @maintenant)").run({ maintenant });
    })();
  } finally {
    db.close();
  }
  return { sites, motsCles, taches, projet: { id: IDS.projet, cartes } };
}

export function preparer(argv) {
  const fichier = choisirSortie(argv);
  if (existsSync(fichier)) {
    if (!argv.includes("--ecraser")) throw new Error(`Le fichier existe déjà : ${fichier} (ajoutez --ecraser pour le recréer).`);
    for (const suffixe of ["", "-wal", "-shm", "-journal"]) rmSync(fichier + suffixe, { force: true });
  }
  mkdirSync(dirname(fichier), { recursive: true });
  migrer(fichier);
  const donnees = semer(fichier);
  return { databaseUrl: enFichierUrl(fichier), fichier, plafondChatUsd: 5, ...donnees };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    console.log(JSON.stringify(preparer(process.argv.slice(2)), null, 2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
