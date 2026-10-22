import { isHtmlPage } from "./checks-logic-helpers";
import type { AuditStore, FinalizeLinksResult, PageBatchItem } from "./crawl-types";
import type { AuditLinkData, AuditPageData } from "./types";

/** Longueur maximale du texte d'ancre conservé (même valeur que persist.ts). */
const ANCHOR_MAX_LENGTH = 120;

/** Magasin en mémoire : même interface et même sémantique que `createPrismaAuditStore` (persist.ts), pour les tests du robot. */
export interface MemoryAuditStore extends AuditStore {
  /** Pages par URL. */
  pages: Map<string, AuditPageData>;
  /** Liens, avec `toPageUrl` et `toStatus` renseignés par `finalizeLinks`. */
  readonly links: AuditLinkData[];
}

/** `followLinks` faux = source « site » désactivée dans les réglages : aucune orpheline (comme persist.ts et le contrôle page-orphan). */
export function createMemoryAuditStore(opts: { followLinks?: boolean } = {}): MemoryAuditStore {
  const pages = new Map<string, AuditPageData>();
  const links: AuditLinkData[] = [];

  const isBroken = (target: AuditPageData): boolean => (target.statusCode ?? 0) >= 400 || target.fetchError !== null;

  return {
    pages,
    links,

    async savePages(items: PageBatchItem[]): Promise<void> {
      // Une même URL deux fois dans un lot : la dernière l'emporte.
      const byUrl = new Map<string, PageBatchItem>();
      for (const it of items) byUrl.set(it.page.url, it);
      for (const { page, links: pageLinks } of byUrl.values()) {
        pages.set(page.url, { ...page, crawledAt: page.crawledAt ?? new Date() });
        // Liens de la page réécrits : on retire les anciens (en place, `links` reste la même liste).
        for (let i = links.length - 1; i >= 0; i--) if (links[i].fromUrl === page.url) links.splice(i, 1);
        const seen = new Set<string>();
        for (const l of pageLinks) {
          if (seen.has(l.toUrl)) continue; // doublon de cible : ignoré
          seen.add(l.toUrl);
          links.push({
            fromUrl: page.url,
            toUrl: l.toUrl,
            toPageUrl: null,
            isInternal: l.isInternal,
            nofollow: l.nofollow,
            anchor: l.anchor === null ? null : l.anchor.slice(0, ANCHOR_MAX_LENGTH),
            toStatus: l.isInternal ? null : (l.toStatus ?? null), // externe : statut sondé par le robot, conservé
          });
        }
      }
    },

    async finalizeLinks(): Promise<FinalizeLinksResult> {
      const sources = new Map<string, Set<string>>();
      const broken = new Map<string, number>();
      let internalLinks = 0;
      let brokenInternalLinks = 0;
      for (const l of links) {
        const target = l.isInternal ? pages.get(l.toUrl) : undefined;
        l.toPageUrl = target ? target.url : null;
        if (l.isInternal) l.toStatus = target ? target.statusCode : null; // les liens externes gardent le statut sondé
        if (!l.isInternal) continue;
        internalLinks++;
        if (!target) continue;
        if (l.fromUrl !== target.url) {
          const set = sources.get(target.url) ?? new Set<string>();
          set.add(l.fromUrl);
          sources.set(target.url, set);
        }
        if (isBroken(target)) {
          brokenInternalLinks++;
          broken.set(l.fromUrl, (broken.get(l.fromUrl) ?? 0) + 1);
        }
      }
      let orphanPages = 0;
      for (const p of pages.values()) {
        p.inlinks = sources.get(p.url)?.size ?? 0;
        p.brokenLinksOut = broken.get(p.url) ?? 0;
        // Même définition que `page-orphan` et que persist.ts : page HTML lue, dans le sitemap, jamais atteinte par un lien (profondeur nulle).
        if (opts.followLinks !== false && p.inSitemap && p.depth == null && isHtmlPage(p)) orphanPages++;
      }
      return { storedLinks: links.length, internalLinks, brokenInternalLinks, orphanPages };
    },
  };
}
