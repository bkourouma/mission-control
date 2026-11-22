import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT, envE2E } from "../env.cjs";

/**
 * Amorçage de la base e2e avec les jeux de démonstration du dépôt (scripts/seed-demo.ts, scripts/seed-youtube-demo.ts).
 *
 * Les scripts tournent dans un processus `tsx` qui reçoit EXACTEMENT l'environnement du serveur de test (`envE2E()`) :
 * même DATABASE_URL (e2e/.data/e2e.db) et même ENCRYPTION_KEY factice. Cette clé est tirée une fois par le processus
 * principal de Playwright (e2e/env.cjs, via E2E_FAKE_ENCRYPTION_KEY) et héritée par les workers : elle est donc stable
 * pour tout un lancement, et ce n'est jamais une vraie clé.
 *
 * Aucun réseau : les comptes démo (settings.demo) passent par DemoProvider (src/lib/email/accounts.ts) et leurs réponses
 * sont simulées (src/lib/email/send.ts → `simulated: true`) ; les chaînes YouTube démo ne sont jamais synchronisées.
 */
const TSX = path.join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");

function runTsx(args: string[]): string {
  if (!process.env.E2E_FAKE_ENCRYPTION_KEY) {
    throw new Error("E2E_FAKE_ENCRYPTION_KEY absente : la clé factice du serveur n'a pas été héritée du processus Playwright.");
  }
  const r = spawnSync(process.execPath, [TSX, ...args], { cwd: ROOT, env: envE2E() as NodeJS.ProcessEnv, encoding: "utf8", timeout: 90_000 });
  if (r.status !== 0) throw new Error(`tsx ${args.join(" ")} a échoué (${r.status}) :\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

/** Recrée les données démo « mail » : 3 comptes, 15 e-mails, 3 projets Kanban, 4 messages WhatsApp (efface d'abord l'ancienne démo). */
export function seedDemo(): void {
  runTsx(["scripts/seed-demo.ts"]);
}

/** Supprime UNIQUEMENT les données démo « mail » (comptes démo et leurs e-mails, projets « (démo) », messages WhatsApp démo). */
export function clearDemo(): void {
  runTsx(["scripts/seed-demo.ts", "--clear"]);
}

/** Recrée les chaînes YouTube démo (1 chaîne « à toi » + 2 concurrents, vidéos, idées). */
export function seedYoutubeDemo(): void {
  runTsx(["scripts/seed-youtube-demo.ts", "--clear"]);
  runTsx(["scripts/seed-youtube-demo.ts"]);
}

/**
 * Enregistre une session Claude « du PC » comme le ferait l'agent (scripts/sync-claude-sessions.mjs), mais en appelant
 * directement `recordSessionReport` : l'API d'ingestion exige INGEST_TOKEN, volontairement vide en e2e.
 */
export function seedClaudeSession(opts: { sessionId: string; title: string; prompt: string; reply: string; cwd?: string }): void {
  const now = Date.now();
  const report = {
    host: "PC-E2E",
    sessions: [
      {
        sessionId: opts.sessionId,
        cwd: opts.cwd ?? "D:\\APP\\projet-e2e",
        title: opts.title,
        branch: "main",
        entrypoint: "claude-desktop",
        model: "claude-e2e",
        live: true,
        startedAt: new Date(now - 10 * 60_000).toISOString(),
        lastActivityAt: new Date(now - 30_000).toISOString(),
        fromCursor: 0,
        cursor: 100,
        events: [
          { kind: "prompt", title: opts.prompt, at: new Date(now - 9 * 60_000).toISOString() },
          { kind: "tool_use", tool: "Edit", toolUseId: "tu-e2e-1", title: "Edit src/exemple.ts", at: new Date(now - 8 * 60_000).toISOString() },
          { kind: "tool_result", toolUseId: "tu-e2e-1", title: "ok", at: new Date(now - 8 * 60_000).toISOString() },
          { kind: "text", title: opts.reply, at: new Date(now - 60_000).toISOString() },
        ],
      },
    ],
  };
  const code = `
    import { recordSessionReport } from "@/lib/claude-sessions";
    import { prisma } from "@/lib/db";
    import { sessionReportSchema } from "@/lib/schemas";
    const report = sessionReportSchema.parse(JSON.parse(process.env.E2E_SESSION_REPORT ?? "{}"));
    recordSessionReport(report).finally(() => prisma.$disconnect());
  `;
  process.env.E2E_SESSION_REPORT = JSON.stringify(report);
  try {
    runTsx(["--eval", code]);
  } finally {
    delete process.env.E2E_SESSION_REPORT;
  }
}
