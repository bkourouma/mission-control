import { test as base, expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Fixtures et helpers partagés par toutes les specs e2e.
 * Importer `test` et `expect` d'ici (jamais de @playwright/test directement) pour bénéficier du garde-fou d'erreurs.
 */

/**
 * Exceptions documentées du garde-fou : motifs (sur le texte du message console / de l'erreur de page)
 * ou règles (sur la réponse HTTP) tolérés. Chaque ajout doit être justifié par un commentaire.
 */
export const EXCEPTIONS_CONSOLE: RegExp[] = [
  // Chargement de ressource en échec : le détail (URL, statut) est vérifié séparément via les réponses HTTP >= 500.
  /Failed to load resource/i,
];
export const EXCEPTIONS_HTTP: Array<(url: string, status: number) => boolean> = [
  // Exemple : (url) => url.includes("/api/ressource-externe-connue-en-erreur")
];

type Problemes = { console: string[]; http: string[] };

export const test = base.extend<{ garde: Problemes }>({
  // Collecte, pendant tout le test, les erreurs console, les exceptions de page et les réponses HTTP >= 500 ;
  // fait échouer le test à la fin s'il y en a (hors exceptions ci-dessus). `auto` : actif sans être demandé.
  garde: [
    async ({ page }, use) => {
      const pb: Problemes = { console: [], http: [] };
      page.on("console", (m) => {
        if (m.type() !== "error") return;
        const t = m.text();
        if (!EXCEPTIONS_CONSOLE.some((r) => r.test(t))) pb.console.push(t);
      });
      page.on("pageerror", (e) => pb.console.push(`pageerror: ${e.message}`));
      page.on("response", (r) => {
        if (r.status() >= 500 && !EXCEPTIONS_HTTP.some((f) => f(r.url(), r.status()))) {
          pb.http.push(`${r.status()} ${r.request().method()} ${r.url()}`);
        }
      });
      await use(pb);
      expect.soft(pb.http, "réponses HTTP >= 500").toEqual([]);
      expect.soft(pb.console, "erreurs console / de page").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

/** Suffixe horodaté (+ aléa court) pour des noms/domaines uniques dans la base partagée. Ex. : `uniq("site")` -> `site-lw3k9a-x7`. */
export function uniq(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 4)}`;
}

/** Crée un site (projet SEO) via `POST /api/seo/sites` et renvoie son id. Nom et domaine uniques par défaut. */
export async function creerSite(
  request: APIRequestContext,
  opts: { name?: string; domain?: string; scope?: "DOMAIN" | "SUBDOMAIN" | "PATH"; scopeValue?: string | null; country?: string; language?: string } = {},
): Promise<{ id: string; name: string; domain: string }> {
  const u = uniq("e2e");
  const domain = opts.domain ?? `${u}.example.com`;
  const name = opts.name ?? `Site ${u}`;
  const res = await request.post("/api/seo/sites", {
    data: {
      name,
      domain,
      scope: opts.scope ?? "DOMAIN",
      scopeValue: opts.scopeValue ?? null,
      country: opts.country ?? "ci",
      language: opts.language ?? "fr",
    },
  });
  if (res.status() !== 201) throw new Error(`creerSite : ${res.status()} ${await res.text()}`);
  const dto = (await res.json()) as { id: string; name: string; domain: string };
  return { id: dto.id, name: dto.name, domain: dto.domain };
}

/** Attend un toast sonner contenant le texte (chaîne ou motif) et le renvoie. */
export async function attendreToast(page: Page, texte: string | RegExp, timeout = 15_000) {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: texte }).first();
  await expect(toast).toBeVisible({ timeout });
  return toast;
}

/** Étape nommée du rapport (wrapper de `test.step`) : rapports lisibles, échec localisé. */
export function etape<T>(nom: string, fn: () => Promise<T>): Promise<T> {
  return test.step(nom, fn);
}
