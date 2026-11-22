import type { APIRequestContext } from "@playwright/test";
import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { DB_FILE } from "../env.cjs";

/**
 * Prérequis d'une création de blog par mot-clé (src/lib/seo/operations/editorial*.ts) pour un site :
 *  - un dépôt GitHub relié au site (projet + dépôt créés par l'API, lien par `PUT /api/analytics/:id/repo`) ;
 *  - un fait métier validé (API des opérations du site) ;
 *  - un inventaire complet et récent du site (SiteAudit réussi). Un vrai audit explore le site sur Internet : il n'est
 *    pas rejouable ici, la ligne d'audit est donc écrite directement dans la base de test (seule entorse à l'API).
 */
export async function preparerSiteBlog(
  request: APIRequestContext,
  site: { id: string; domain: string },
  repoFullName: string,
): Promise<void> {
  const projet = await request.post("/api/projects", { data: { name: `Projet ${site.domain} ${Date.now()}`, repos: [repoFullName] } });
  if (projet.status() !== 201) throw new Error(`projet : ${projet.status()} ${await projet.text()}`);

  const options = await request.get(`/api/analytics/${site.id}/repo`);
  const repo = ((await options.json()) as { options: { id: string; fullName: string }[] }).options.find((o) => o.fullName === repoFullName);
  if (!repo) throw new Error(`dépôt ${repoFullName} introuvable après création du projet`);
  const lien = await request.put(`/api/analytics/${site.id}/repo`, { data: { repoId: repo.id } });
  if (!lien.ok()) throw new Error(`lien dépôt : ${lien.status()} ${await lien.text()}`);

  const fait = await request.post(`/api/seo/sites/${site.id}/operations`, {
    data: {
      action: "FACT",
      value: {
        kind: "OFFER",
        statement: `${site.domain} propose un logiciel de gestion locative pour les agences et les propriétaires.`,
        source: `https://${site.domain}/`,
        validated: true,
        reviewAt: new Date(Date.now() + 60 * 86_400_000).toISOString(),
      },
    },
  });
  if (!fait.ok()) throw new Error(`fait métier : ${fait.status()} ${await fait.text()}`);

  const db = new Database(DB_FILE, { fileMustExist: true });
  try {
    db.pragma("busy_timeout = 10000");
    const auditId = randomUUID();
    const maintenant = new Date().toISOString();
    db.prepare(
      `INSERT INTO "SiteAudit" ("id","siteId","status","trigger","startedAt","finishedAt","pagesDiscovered","pagesCrawled","settingsSnapshot")
       VALUES (?, ?, 'SUCCESS', 'MANUAL', ?, ?, 2, 2, '{"maxPages":500}')`,
    ).run(auditId, site.id, maintenant, maintenant);
    const page = db.prepare(
      `INSERT INTO "AuditPage" ("auditId","url","finalUrl","statusCode","depth","title","h1","indexable","blockedByRobots","inlinks")
       VALUES (?, ?, ?, 200, ?, ?, ?, 1, 0, 1)`,
    );
    page.run(auditId, `https://${site.domain}/`, `https://${site.domain}/`, 0, "Accueil", "Accueil");
    page.run(auditId, `https://${site.domain}/tarifs`, `https://${site.domain}/tarifs`, 1, "Tarifs", "Tarifs");
  } finally {
    db.close();
  }
}
