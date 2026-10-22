import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/api-client", () => ({ api: vi.fn() }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { CustomChecksPanel } from "./custom-checks-panel";
import type { CustomCheckView } from "./custom-checks-logic";
import { VIEW_BROKEN, VIEW_NESTED, VIEW_SIMPLE } from "./fixtures-custom-checks";

const rendre = (checks: CustomCheckView[]) => renderToStaticMarkup(createElement(CustomChecksPanel, { siteId: "site-1", checks }));

describe("CustomChecksPanel (rendu statique)", () => {
  it("affiche l'état vide avec le lien vers l'explorateur", () => {
    const html = rendre([]);
    expect(html).toContain("0 sur 50 contrôles");
    expect(html).toContain("Enregistrer comme contrôle");
    expect(html).toContain('href="/seo/site-1/audit/pages"');
  });

  it("liste plusieurs contrôles avec filtre, rapport, niveau et lien vers les pages", () => {
    const html = rendre([VIEW_SIMPLE, VIEW_NESTED]);
    expect(html).toContain("2 sur 50 contrôles");
    expect(html).toContain("Pages en erreur indexables");
    expect(html).toContain("Code HTTP est supérieur ou égal à 400 ET Indexable est égal à oui");
    expect(html).toContain("Rapport : Exploration");
    expect(html).toContain("Sans rapport");
    expect(html).toContain("Erreur");
    expect(html).toContain("Avertissement");
    expect(html).toContain('href="/seo/site-1/audit/problemes?controle=custom:c1"');
    expect(html).toContain("Voir les pages concernées");
    expect(html).toContain("Supprimer");
    expect(html).not.toContain("Confirmer la suppression");
  });

  it("signale un contrôle désactivé", () => {
    const html = rendre([VIEW_NESTED]);
    expect(html).toContain("Inactif");
    expect(html).toContain("Activer");
  });

  it("signale un filtre illisible et ne propose que Supprimer", () => {
    const html = rendre([VIEW_BROKEN]);
    expect(html).toContain("Le filtre de ce contrôle est devenu illisible : il ne s&#x27;applique plus. Supprimez-le puis recréez-le depuis l&#x27;explorateur.");
    expect(html).toContain("Cause : Champ inconnu : « foo ».");
    expect(html).toContain("Supprimer");
    expect(html).not.toContain("Renommer");
    expect(html).not.toContain("Voir les pages concernées");
    expect(html).not.toContain('role="switch"');
  });

  it("ne plante pas sur un filtre sans phrase", () => {
    expect(rendre([{ ...VIEW_SIMPLE, filterSummary: null }])).toContain("Filtre vide.");
  });
});
