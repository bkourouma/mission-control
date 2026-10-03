import { describe, expect, it } from "vitest";
import {
  buildTimeline,
  extractRunInfo,
  formatDuration,
  isActive,
  MAX_DETAIL,
  nextRunStatus,
  normalizeStreamEvent,
  redactSecrets,
  relativePath,
  stopOutcome,
  STALE_RUN_MS,
  toolTitle,
  touchedFiles,
} from "@/lib/claude-run-events";

const REPO = "bkourouma/abracodabra";

describe("redactSecrets", () => {
  it("masque les jetons GitHub, Anthropic et Bearer", () => {
    const out = redactSecrets("a ghp_abcdefghijklmnopqrstuvwxyz0123456789 b sk-ant-api03-abcdefghijklmnop c Authorization: Bearer abcdefghijklmnopqrstuv");
    expect(out).not.toMatch(/ghp_abc|sk-ant-api03|abcdefghijklmnopqrstuv/);
    expect(out.match(/\[masqué\]/g)?.length).toBe(3);
  });
  it("garde le nom de la variable et masque sa valeur (.env)", () => {
    expect(redactSecrets("DASHBOARD_PASSWORD=monSuperSecret42\nHOST=localhost")).toBe("DASHBOARD_PASSWORD=[masqué]\nHOST=localhost");
    expect(redactSecrets('apiKey: "abcdef123456"')).toBe('apiKey: "[masqué]"');
  });
  it("masque une clé privée entière", () => {
    expect(redactSecrets("x\n-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----\ny")).toBe("x\n[masqué]\ny");
  });
  it("laisse le texte ordinaire intact", () => {
    const t = "Je corrige le token manquant dans login.ts ligne 12";
    expect(redactSecrets(t)).toBe(t);
  });
});

describe("relativePath / toolTitle", () => {
  it("retire le dossier de travail du relais", () => {
    expect(relativePath("/home/node/work/abracodabra/src/a.ts", REPO)).toBe("src/a.ts");
    expect(relativePath("src/a.ts", REPO)).toBe("src/a.ts");
    expect(relativePath("/etc/hosts", REPO)).toBe("/etc/hosts");
  });
  it("une ligne lisible par outil", () => {
    expect(toolTitle("Edit", { file_path: "/w/abracodabra/src/app.ts" }, REPO)).toBe("Edit src/app.ts");
    expect(toolTitle("Bash", { command: "npm test\n&& echo ok" }, REPO)).toBe("bash: npm test && echo ok");
    expect(toolTitle("Grep", { pattern: "TODO" }, REPO)).toBe("Grep TODO");
    expect(toolTitle("TodoWrite", { todos: [1, 2, 3] }, REPO)).toBe("Plan de travail (3 étapes)");
    expect(toolTitle("Inconnu", undefined, REPO)).toBe("Inconnu");
  });
  it("borne les commandes très longues", () => {
    expect(toolTitle("Bash", { command: "x".repeat(1000) }, REPO).length).toBeLessThanOrEqual(200);
  });
});

describe("normalizeStreamEvent", () => {
  it("system/init → une ligne « session démarrée » avec le modèle", () => {
    const rows = normalizeStreamEvent({ type: "system", subtype: "init", model: "claude-sonnet-5-5", cwd: "/w" }, REPO);
    expect(rows).toEqual([{ kind: "init", title: "Session démarrée (claude-sonnet-5-5)", isError: false, detail: undefined }]);
  });
  it("ignore les autres sous-types système et les types inconnus", () => {
    expect(normalizeStreamEvent({ type: "system", subtype: "hook_started" }, REPO)).toEqual([]);
    expect(normalizeStreamEvent({ type: "stream_event", event: {} }, REPO)).toEqual([]);
    expect(normalizeStreamEvent(null, REPO)).toEqual([]);
    expect(normalizeStreamEvent("texte", REPO)).toEqual([]);
  });
  it("assistant : un message texte ET un appel d'outil donnent deux événements, dans l'ordre", () => {
    const rows = normalizeStreamEvent(
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Je lis le fichier de configuration." },
            { type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "/w/abracodabra/package.json" } },
          ],
        },
      },
      REPO,
    );
    expect(rows.map((r) => [r.kind, r.title])).toEqual([
      ["text", "Je lis le fichier de configuration."],
      ["tool_use", "Read package.json"],
    ]);
    expect(rows[1]).toMatchObject({ tool: "Read", toolUseId: "toolu_1" });
    expect(rows[1].detail).toContain('"file_path"');
  });
  it("ignore la réflexion (thinking) et les blocs vides", () => {
    expect(normalizeStreamEvent({ type: "assistant", message: { content: [{ type: "thinking", thinking: "…" }, { type: "text", text: "   " }] } }, REPO)).toEqual([]);
  });
  it("user/tool_result : texte simple, liste de blocs, et erreur", () => {
    const ok = normalizeStreamEvent({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "ligne 1\nligne 2" }] } }, REPO);
    expect(ok[0]).toMatchObject({ kind: "tool_result", toolUseId: "toolu_1", title: "ligne 1 ligne 2", detail: "ligne 1\nligne 2", isError: false });
    const list = normalizeStreamEvent({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }] } }, REPO);
    expect(list[0].detail).toBe("a\nb");
    const err = normalizeStreamEvent({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "ENOENT", is_error: true }] } }, REPO);
    expect(err[0]).toMatchObject({ isError: true, title: "Erreur : ENOENT" });
  });
  it("tool_result vide : libellé explicite", () => {
    expect(normalizeStreamEvent({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: "" }] } }, REPO)[0].title).toBe("(sortie vide)");
  });
  it("result : succès et erreur", () => {
    expect(normalizeStreamEvent({ type: "result", subtype: "success", is_error: false, result: "Fini." }, REPO)[0]).toMatchObject({ kind: "result", title: "Terminé", detail: "Fini.", isError: false });
    expect(normalizeStreamEvent({ type: "result", subtype: "error_max_turns", is_error: true }, REPO)[0]).toMatchObject({ title: "Terminé avec erreur (error_max_turns)", isError: true });
  });
  it("log du relais", () => {
    expect(normalizeStreamEvent({ type: "log", message: "PR ouverte" }, REPO)[0]).toMatchObject({ kind: "log", title: "PR ouverte", isError: false });
    expect(normalizeStreamEvent({ type: "log", message: "push refusé", level: "error" }, REPO)[0].isError).toBe(true);
    expect(normalizeStreamEvent({ type: "log" }, REPO)).toEqual([]);
  });
  it("masque les secrets dans le titre ET le détail ; borne la taille", () => {
    const rows = normalizeStreamEvent({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: `TOKEN=abcdef123456\n${"y".repeat(20_000)}` }] } }, REPO);
    expect(rows[0].title).not.toContain("abcdef123456");
    expect(rows[0].detail).not.toContain("abcdef123456");
    expect(rows[0].detail!.length).toBeLessThanOrEqual(MAX_DETAIL);
  });
});

describe("extractRunInfo", () => {
  it("lit coût, tours et message final de l'événement result", () => {
    expect(extractRunInfo({ type: "result", subtype: "success", is_error: false, total_cost_usd: 0.42, num_turns: 7, result: "OK" })).toEqual({ costUsd: 0.42, turns: 7, summary: "OK", failed: false });
  });
  it("lit le modèle de l'init, ignore le reste", () => {
    expect(extractRunInfo({ type: "system", subtype: "init", model: "m" })).toEqual({ model: "m" });
    expect(extractRunInfo({ type: "assistant" })).toEqual({});
    expect(extractRunInfo(42)).toEqual({});
  });
  it("rejette un coût négatif ou non numérique", () => {
    expect(extractRunInfo({ type: "result", subtype: "success", total_cost_usd: -1, num_turns: "3" })).toMatchObject({ costUsd: undefined, turns: undefined });
  });
  it("signale l'échec", () => {
    expect(extractRunInfo({ type: "result", subtype: "error_during_execution" }).failed).toBe(true);
  });
});

describe("nextRunStatus", () => {
  it("un état final ne change plus", () => {
    for (const s of ["SUCCESS", "FAILED", "STOPPED"] as const) expect(nextRunStatus(s, "RUNNING", false)).toBe(s);
  });
  it("un rapport sans statut fait passer QUEUED en RUNNING, et laisse RUNNING tel quel", () => {
    expect(nextRunStatus("QUEUED", undefined, false)).toBe("RUNNING");
    expect(nextRunStatus("RUNNING", undefined, false)).toBe("RUNNING");
  });
  it("applique le statut rapporté", () => {
    expect(nextRunStatus("RUNNING", "SUCCESS", false)).toBe("SUCCESS");
    expect(nextRunStatus("RUNNING", "FAILED", false)).toBe("FAILED");
  });
  it("arrêt demandé + échec rapporté (Claude tué) = « arrêté »", () => {
    expect(nextRunStatus("RUNNING", "FAILED", true)).toBe("STOPPED");
    expect(nextRunStatus("RUNNING", "SUCCESS", true)).toBe("SUCCESS"); // fini juste avant l'arrêt : c'est un succès
  });
});

describe("stopOutcome", () => {
  const now = new Date("2026-10-03T10:00:00Z");
  it("déjà fini", () => expect(stopOutcome("SUCCESS", now, now)).toBe("already-final"));
  it("pas encore démarré : arrêt immédiat", () => expect(stopOutcome("QUEUED", now, now)).toBe("stop-now"));
  it("en cours et vivant : demande transmise au relais", () => expect(stopOutcome("RUNNING", new Date(now.getTime() - 10_000), now)).toBe("request"));
  it("en cours mais silencieux depuis trop longtemps : arrêt immédiat", () => expect(stopOutcome("RUNNING", new Date(now.getTime() - STALE_RUN_MS - 1), now)).toBe("stop-now"));
});

describe("divers", () => {
  it("isActive", () => {
    expect(isActive("QUEUED")).toBe(true);
    expect(isActive("RUNNING")).toBe(true);
    expect(isActive("FAILED")).toBe(false);
  });
  it("formatDuration", () => {
    expect(formatDuration(4_000)).toBe("4 s");
    expect(formatDuration(192_000)).toBe("3 min 12 s");
    expect(formatDuration(3_900_000)).toBe("1 h 05 min");
  });
});

describe("buildTimeline / touchedFiles", () => {
  const ev = (seq: number, over: Partial<Parameters<typeof buildTimeline>[0][number]>) => ({ seq, kind: "text" as const, tool: null, toolUseId: null, title: `e${seq}`, detail: null, isError: false, ...over });

  it("fusionne un résultat avec son appel, garde l'ordre, laisse un appel sans résultat « en cours »", () => {
    const items = buildTimeline([
      ev(1, { kind: "text" }),
      ev(2, { kind: "tool_use", tool: "Read", toolUseId: "a", title: "Read x" }),
      ev(3, { kind: "tool_use", tool: "Bash", toolUseId: "b", title: "bash: ls" }),
      ev(4, { kind: "tool_result", toolUseId: "a", title: "contenu", detail: "contenu complet" }),
    ]);
    expect(items.map((i) => i.seq)).toEqual([1, 2, 3]);
    expect(items[1].result).toEqual({ title: "contenu", detail: "contenu complet", isError: false });
    expect(items[2].result).toBeUndefined();
  });
  it("un résultat orphelin reste visible", () => {
    const items = buildTimeline([ev(1, { kind: "tool_result", toolUseId: "zzz", title: "orphelin" })]);
    expect(items).toHaveLength(1);
    expect(items[0].title).toBe("orphelin");
  });
  it("fichiers touchés : seulement les outils d'écriture, sans doublon", () => {
    const f = touchedFiles([
      { kind: "tool_use", tool: "Read", title: "Read a.ts" },
      { kind: "tool_use", tool: "Edit", title: "Edit src/a.ts" },
      { kind: "tool_use", tool: "Write", title: "Write src/b.ts" },
      { kind: "tool_use", tool: "Edit", title: "Edit src/a.ts" },
      { kind: "tool_use", tool: "Bash", title: "bash: rm c.ts" },
      { kind: "text", tool: null, title: "Edit z" },
    ]);
    expect(f).toEqual(["src/a.ts", "src/b.ts"]);
  });
});
