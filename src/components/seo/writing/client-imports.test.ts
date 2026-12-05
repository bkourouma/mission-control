/**
 * Frontière client / serveur des écrans de rédaction (voir `src/test/client-imports.ts`, qui porte la logique, et
 * `src/test/client-imports.test.ts`, qui couvre tout `src/components` et `src/app`).
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clientModules, diskReader, findViolations, listSources, SRC } from "@/test/client-imports";

const WRITING_DIR = join(SRC, "components/seo/writing");
const reader = diskReader();

describe("frontière client / serveur des écrans de rédaction", () => {
  const clients = clientModules(listSources(WRITING_DIR), reader);

  it("repère bien les modules client du dossier (l'éditeur et ses panneaux en font partie)", () => {
    const names = clients.map((f) => f.slice(WRITING_DIR.length + 1).split("\\").join("/"));
    expect(names).toEqual(expect.arrayContaining(["editor-screen.tsx", "brief-panel.tsx", "internal-links-panel.tsx", "publication-panel.tsx"]));
  });

  it("aucun module client n'atteint, même par ricochet ou par import dynamique, un module réservé au serveur", () => {
    expect(findViolations(clients, { reader })).toEqual([]);
  });

  it("le détecteur signale un import dynamique du client Prisma atteint par ricochet (module serveur de la rédaction)", () => {
    expect(findViolations(["src/lib/seo/writing/brief.ts"], { reader })).toContain("lib/seo/writing/brief.ts → lib/seo/writing/brief-questions-store.ts → lib/db.ts");
  });

  it("le module des questions du brief, importé par l'éditeur, reste sans dépendance serveur", () => {
    expect(findViolations(["src/lib/seo/writing/brief-questions.ts"], { reader })).toEqual([]);
  });
});
