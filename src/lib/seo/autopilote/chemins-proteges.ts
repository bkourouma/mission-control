/**
 * Correspondance des fichiers d'une pull request avec les motifs de chemins protégés (glob). Rempli par le contrôle des chemins protégés.
 */
import { NonImplemente } from "./erreurs";

export function findProtectedPathViolations(files: readonly string[], patterns: readonly string[]): string[] {
  void files;
  void patterns;
  throw new NonImplemente("findProtectedPathViolations");
}

export function matchesGlob(path: string, pattern: string): boolean {
  void path;
  void pattern;
  throw new NonImplemente("matchesGlob");
}
