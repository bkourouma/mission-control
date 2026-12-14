// Les scripts .ts de ce dossier sont lancés par tsx, qui les compile en CommonJS (package.json sans "type": "module").
// Un « await » au niveau racine y fait échouer le démarrage : « Top-level await is currently not supported with the "cjs" output format ».
// Ce défaut ne se voit ni au typecheck ni dans les tests des fonctions appelées : seul le lancement du script le montre.
// Ce test lit chaque script avec l'analyseur de TypeScript et refuse tout « await » hors d'une fonction.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const DOSSIER = fileURLToPath(new URL(".", import.meta.url));

/** Tous les fichiers .ts du dossier scripts/, sous-dossiers compris. */
function fichiersTs(dossier) {
  const trouves = [];
  for (const entree of readdirSync(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, entree.name);
    if (entree.isDirectory()) trouves.push(...fichiersTs(chemin));
    else if (entree.name.endsWith(".ts") && !entree.name.endsWith(".d.ts")) trouves.push(chemin);
  }
  return trouves;
}

/** Lignes (à partir de 1) des « await » et « for await » situés hors de toute fonction. */
function awaitsAuNiveauRacine(source, nomFichier = "script.ts") {
  const fichier = ts.createSourceFile(nomFichier, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  const lignes = [];
  const visiter = (noeud) => {
    // Un « await » dans une fonction (déclaration, flèche, méthode) n'est pas au niveau racine.
    if (ts.isFunctionLike(noeud)) return;
    const forAwait = ts.isForOfStatement(noeud) && noeud.awaitModifier !== undefined;
    if (ts.isAwaitExpression(noeud) || forAwait) lignes.push(fichier.getLineAndCharacterOfPosition(noeud.getStart(fichier)).line + 1);
    ts.forEachChild(noeud, visiter);
  };
  visiter(fichier);
  return lignes;
}

describe("scripts .ts lancés par tsx", () => {
  it("le détecteur voit un await racine et ignore ceux des fonctions", () => {
    expect(awaitsAuNiveauRacine("const a = await f();\nawait g();")).toEqual([1, 2]);
    expect(awaitsAuNiveauRacine("for await (const x of flux()) console.log(x);")).toEqual([1]);
    expect(awaitsAuNiveauRacine("async function main() { await f(); }\nconst g = async () => { await f(); };\nmain();")).toEqual([]);
    expect(awaitsAuNiveauRacine("class A { async m() { await f(); } }")).toEqual([]);
  });

  it("aucun script n'a d'await au niveau racine", () => {
    const fichiers = fichiersTs(DOSSIER);
    expect(fichiers.length).toBeGreaterThan(0);
    const fautifs = fichiers
      .map((chemin) => ({ fichier: relative(DOSSIER, chemin).replaceAll("\\", "/"), lignes: awaitsAuNiveauRacine(readFileSync(chemin, "utf8"), chemin) }))
      .filter((f) => f.lignes.length > 0);
    expect(fautifs).toEqual([]);
  });
});
