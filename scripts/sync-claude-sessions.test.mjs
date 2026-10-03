import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createAgent,
  isClaudeProcess,
  main,
  parseArgs,
  parseProcessList,
  parseTranscriptLine,
  readLines,
  redact,
  relativize,
  repoFromRemote,
  toolTitle,
  userPromptText,
} from "./sync-claude-sessions.mjs";

const CWD = "D:\\APP\\Mon Projet";
const SID = "11111111-2222-3333-4444-555555555555";

describe("masquage et titres", () => {
  it("masque les secrets courants", () => {
    expect(redact("token ghp_abcdefghijklmnopqrstuvwxyz0123456789")).not.toContain("ghp_abc");
    expect(redact("API_KEY=supersecretvalue1")).toBe("API_KEY=[masqué]");
    expect(redact("rien de spécial")).toBe("rien de spécial");
  });
  it("retire le dossier de travail des chemins (Windows, Unix, casse ignorée)", () => {
    expect(relativize("Edit D:\\APP\\Mon Projet\\src\\a.ts", CWD)).toBe("Edit src\\a.ts");
    expect(relativize("Edit d:/app/mon projet/src/a.ts", CWD)).toBe("Edit src/a.ts");
    expect(relativize("Edit /etc/hosts", CWD)).toBe("Edit /etc/hosts");
    expect(relativize("texte", undefined)).toBe("texte");
  });
  it("une ligne lisible par outil", () => {
    expect(toolTitle("Edit", { file_path: `${CWD}\\src\\a.ts` }, CWD)).toBe("Edit src\\a.ts");
    expect(toolTitle("Bash", { command: "npm test" }, CWD)).toBe("bash: npm test");
    expect(toolTitle("Grep", { pattern: "foo", path: CWD }, CWD)).toBe("Grep foo");
    expect(toolTitle("TodoWrite", { todos: [1, 2, 3] }, CWD)).toBe("Plan de travail (3 étapes)");
    expect(toolTitle("mcp__x__y", {}, CWD)).toBe("mcp__x__y");
    expect(toolTitle("Bash", { command: "curl -H 'Authorization: Bearer abcdefghijklmnop1234'" }, CWD)).not.toContain("abcdefghijklmnop1234");
  });
  it("message de l'utilisateur : retire les balises internes, ignore le bruit", () => {
    expect(userPromptText("Bonjour <system-reminder>secret interne</system-reminder>")).toBe("Bonjour");
    expect(userPromptText("<system-reminder>x</system-reminder>")).toBe("");
    expect(userPromptText("<command-name>/clear</command-name>")).toBe("");
    expect(userPromptText("<task-notification><task-id>1</task-id></task-notification>")).toBe("");
    expect(userPromptText("Caveat: The messages below were generated…")).toBe("");
    expect(userPromptText("Corrige le <pasted_content id=\"z\">gros texte</pasted_content id=\"z\"> svp")).toBe("Corrige le [contenu collé] svp");
  });
});

describe("parseTranscriptLine", () => {
  it("texte et outils de Claude ; les réflexions sont ignorées", () => {
    const { events, meta } = parseTranscriptLine(
      {
        type: "assistant",
        cwd: CWD,
        gitBranch: "main",
        entrypoint: "claude-desktop",
        timestamp: "2026-10-03T09:00:00Z",
        message: {
          model: "claude-sonnet-5-5",
          content: [
            { type: "thinking", thinking: "réflexion privée" },
            { type: "text", text: "Je lis le fichier." },
            { type: "tool_use", id: "tu1", name: "Read", input: { file_path: `${CWD}\\src\\a.ts` } },
            { type: "tool_use", id: "tu2", name: "Write", input: { file_path: `${CWD}\\x.ts`, content: "CONTENU SECRET DU FICHIER" } },
            { type: "tool_use", id: "tu3", name: "Bash", input: { command: "npm test" } },
          ],
        },
      },
      undefined,
    );
    expect(events.map((e) => [e.kind, e.title])).toEqual([
      ["text", "Je lis le fichier."],
      ["tool_use", "Read src\\a.ts"],
      ["tool_use", "Write x.ts"],
      ["tool_use", "bash: npm test"],
    ]);
    // Seules les commandes gardent un détail : le contenu écrit dans un fichier reste sur le PC.
    expect(events[2].detail).toBeUndefined();
    expect(events[3].detail).toBe("npm test");
    expect(JSON.stringify(events)).not.toContain("réflexion privée");
    expect(JSON.stringify(events)).not.toContain("CONTENU SECRET");
    expect(meta).toMatchObject({ cwd: CWD, branch: "main", entrypoint: "claude-desktop", model: "claude-sonnet-5-5" });
  });

  it("résultats d'outils : jamais le contenu, seulement réussi / erreur", () => {
    const { events } = parseTranscriptLine({
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "tu1", content: "LIGNE 1 DU FICHIER\nmot de passe du client" },
          { type: "tool_result", tool_use_id: "tu2", is_error: true, content: [{ type: "text", text: `ENOENT: ${CWD}\\absent.txt` }] },
        ],
      },
    }, CWD);
    expect(events).toEqual([
      { kind: "tool_result", toolUseId: "tu1", title: "Terminé", isError: false, at: undefined },
      { kind: "tool_result", toolUseId: "tu2", title: "Erreur : ENOENT: absent.txt", isError: true, at: undefined },
    ]);
    expect(JSON.stringify(events)).not.toContain("LIGNE 1");
  });

  it("message de l'utilisateur, titre personnalisé, sous-agents et lignes inconnues", () => {
    expect(parseTranscriptLine({ type: "user", message: { content: "Fais un test" } }).events).toMatchObject([{ kind: "prompt", title: "Fais un test" }]);
    expect(parseTranscriptLine({ type: "user", message: { content: [{ type: "text", text: "Avec image" }, { type: "image" }] } }).events).toHaveLength(1);
    expect(parseTranscriptLine({ type: "custom-title", customTitle: "Mon titre" }).meta.title).toBe("Mon titre");
    expect(parseTranscriptLine({ type: "user", isSidechain: true, message: { content: "sous-agent" } }).events).toEqual([]);
    expect(parseTranscriptLine({ type: "user", isMeta: true, message: { content: "interne" } }).events).toEqual([]);
    for (const odd of [null, 42, "x", [], { type: "file-history-snapshot" }, { type: "assistant", message: null }, { type: "user", message: { content: 5 } }]) {
      expect(parseTranscriptLine(odd).events).toEqual([]);
    }
  });
});

describe("lecture des octets", () => {
  let dir;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "mc-read-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("lignes complètes avec leur octet de fin ; la dernière ligne incomplète attend", () => {
    const f = join(dir, "t.jsonl");
    writeFileSync(f, 'a\nbé\nincomplet');
    const r = readLines(f, 0);
    expect(r.lines.map((l) => l.text)).toEqual(["a", "bé"]);
    expect(r.lines.map((l) => l.end)).toEqual([2, 6]); // « é » pèse 2 octets
    appendFileSync(f, " fini\n");
    expect(readLines(f, 6).lines.map((l) => l.text)).toEqual(["incomplet fini"]);
    expect(readLines(f, 6 + 14 + 1 + 5).lines).toEqual([]);
  });
  it("reprise au milieu d'une ligne : la première ligne partielle est écartée", () => {
    const f = join(dir, "t.jsonl");
    writeFileSync(f, "premiere\nseconde\n");
    expect(readLines(f, 3, { dropFirstPartial: true }).lines.map((l) => l.text)).toEqual(["seconde"]);
  });
  it("lecture plafonnée : signalée", () => {
    const f = join(dir, "t.jsonl");
    writeFileSync(f, "aaaa\nbbbb\ncccc\n");
    const r = readLines(f, 0, { maxBytes: 8 });
    expect(r.lines.map((l) => l.text)).toEqual(["aaaa"]);
    expect(r.truncated).toBe(true);
  });
});

describe("dépôt et processus", () => {
  it("dépôt GitHub d'après l'adresse du remote", () => {
    expect(repoFromRemote("git@github.com:bkourouma/immotopia.git\n")).toBe("bkourouma/immotopia");
    expect(repoFromRemote("https://github.com/bkourouma/OpenSEO")).toBe("bkourouma/OpenSEO");
    expect(repoFromRemote("https://x-access-token:abc@github.com/o/d.git")).toBe("o/d");
    expect(repoFromRemote("https://gitlab.com/o/d.git")).toBeNull();
    expect(repoFromRemote("")).toBeNull();
  });
  it("liste des processus (Windows et Unix)", () => {
    const win = parseProcessList('"claude.exe","23000","Console","1","300 Ko"\r\n"svchost.exe","4","Services","0","1 Ko"\r\n', "win32");
    expect(win.get(23000)).toBe("claude.exe");
    const unix = parseProcessList("  101 /usr/bin/node\n  7 claude\n", "linux");
    expect(unix.get(101)).toBe("node");
    expect(unix.get(7)).toBe("claude");
    expect(isClaudeProcess("claude.exe")).toBe(true);
    expect(isClaudeProcess("chrome.exe")).toBe(false);
    expect(isClaudeProcess(undefined)).toBe(false);
  });
});

// ───────────────────────── l'agent, de bout en bout ─────────────────────────

const line = (o) => `${JSON.stringify(o)}\n`;
const asst = (blocks, extra = {}) => line({ type: "assistant", cwd: CWD, gitBranch: "main", timestamp: new Date().toISOString(), message: { model: "claude-sonnet-5-5", content: blocks }, ...extra });

describe("agent", () => {
  let home;
  let transcript;
  let live;
  let requests;
  let serverCursors;
  let respond;

  const fakeFetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : null;
    requests.push({ method: init.method, url, body, auth: init.headers.Authorization });
    if (respond) return respond(init, body);
    if (init.method === "GET") return new Response(JSON.stringify({ cursors: serverCursors }), { status: 200 });
    const cursors = {};
    for (const s of body.sessions) {
      // Comme le vrai serveur : n'accepte les événements que s'ils partent de son octet.
      const cur = serverCursors[s.sessionId];
      if (cur === undefined || s.fromCursor === undefined || s.fromCursor === cur) serverCursors[s.sessionId] = s.cursor ?? cur ?? 0;
      cursors[s.sessionId] = serverCursors[s.sessionId];
    }
    return new Response(JSON.stringify({ ok: true, cursors }), { status: 200 });
  };

  const makeAgent = (extra = {}) =>
    createAgent({ base: "http://dash", token: "tok", claudeHome: home, host: "PC", fetchFn: fakeFetch, procs: async () => (live ? new Map([[4242, "claude.exe"]]) : new Map()), repoOf: async () => "bkourouma/mon-projet", ...extra });

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "mc-claude-"));
    mkdirSync(join(home, "sessions"), { recursive: true });
    mkdirSync(join(home, "projects", "D--APP-Mon-Projet"), { recursive: true });
    writeFileSync(join(home, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: SID, cwd: CWD, startedAt: Date.now() - 60_000, name: "Mon titre", entrypoint: "claude-desktop" }));
    transcript = join(home, "projects", "D--APP-Mon-Projet", `${SID}.jsonl`);
    writeFileSync(transcript, line({ type: "user", cwd: CWD, timestamp: new Date().toISOString(), message: { content: "Fais le menu" } }) + asst([{ type: "text", text: "D'accord." }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: `${CWD}\\README.md` } }]));
    live = true;
    requests = [];
    serverCursors = {};
    respond = undefined;
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const posts = () => requests.filter((r) => r.method === "POST");

  it("premier relevé : lit le serveur, envoie la session avec ses événements, le jeton et le dépôt du remote", async () => {
    const r = await makeAgent().cycle();
    expect(r).toMatchObject({ sent: 1, events: 3, more: false });
    expect(requests[0]).toMatchObject({ method: "GET", url: "http://dash/api/ingest/sessions", auth: "Bearer tok" });
    const s = posts()[0].body.sessions[0];
    expect(posts()[0].body.host).toBe("PC");
    expect(s).toMatchObject({ sessionId: SID, cwd: CWD, repo: "bkourouma/mon-projet", title: "Mon titre", branch: "main", live: true, entrypoint: "claude-desktop", model: "claude-sonnet-5-5", fromCursor: 0 });
    expect(s.events.map((e) => e.kind)).toEqual(["prompt", "text", "tool_use"]);
    expect(s.cursor).toBeGreaterThan(0);
    expect(serverCursors[SID]).toBe(s.cursor);
  });

  it("rien de nouveau : silence (pas d'envoi) ; de nouvelles lignes : seulement la suite, depuis l'octet du serveur", async () => {
    const agent = makeAgent();
    await agent.cycle();
    expect((await agent.cycle()).sent).toBe(0);
    const before = serverCursors[SID];
    appendFileSync(transcript, asst([{ type: "text", text: "Voilà." }]));
    const r = await agent.cycle();
    expect(r.sent).toBe(1);
    const s = posts().at(-1).body.sessions[0];
    expect(s.fromCursor).toBe(before);
    expect(s.events.map((e) => e.title)).toEqual(["Voilà."]);
    expect(serverCursors[SID]).toBeGreaterThan(before);
  });

  it("battement de cœur : une session ouverte est re-signalée même sans nouveauté", async () => {
    let t = Date.now();
    const agent = makeAgent({ now: () => t });
    await agent.cycle();
    t += 25_000;
    const r = await agent.cycle();
    expect(r.sent).toBe(1);
    expect(posts().at(-1).body.sessions[0].events).toEqual([]);
  });

  it("fermeture : le processus a disparu → la session repart avec live:false", async () => {
    const agent = makeAgent();
    await agent.cycle();
    live = false;
    await agent.cycle();
    expect(posts().at(-1).body.sessions[0]).toMatchObject({ sessionId: SID, live: false, events: [] });
  });

  it("numéro de processus réattribué à un autre programme : la session n'est pas « ouverte »", async () => {
    const agent = makeAgent({ procs: async () => new Map([[4242, "chrome.exe"]]) });
    await agent.cycle();
    expect(posts()[0].body.sessions[0].live).toBe(false);
  });

  it("serveur en retard ou en avance sur l'agent : on repart de l'octet du serveur, sans doublon", async () => {
    serverCursors[SID] = 0;
    const first = await makeAgent().cycle();
    expect(first.sent).toBe(1);
    expect(posts()[0].body.sessions[0].fromCursor).toBe(0);
    // Le serveur répond « j'en suis à 10 » (envoi ignoré de son côté) : l'agent s'aligne au relevé suivant.
    respond = (init) => new Response(JSON.stringify({ ok: true, cursors: { [SID]: 10 } }), { status: 200 });
    const agent = makeAgent();
    serverCursors[SID] = 10;
    await agent.cycle();
    expect(posts().at(-1).body.sessions[0].fromCursor).toBe(10);
  });

  it("session déjà longue vue pour la première fois : seule la fin est reprise, sans ligne coupée", async () => {
    const big = join(home, "projects", "D--APP-Mon-Projet", "99999999-aaaa-bbbb-cccc-dddddddddddd.jsonl");
    let content = "";
    for (let i = 0; i < 6000; i++) content += asst([{ type: "text", text: `message numéro ${i} ${"x".repeat(100)}` }]);
    writeFileSync(big, content);
    const agent = makeAgent();
    await agent.cycle();
    const s = posts()[0].body.sessions.find((x) => x.sessionId.startsWith("99999999"));
    expect(s.fromCursor).toBeGreaterThan(0);
    expect(s.events.length).toBeGreaterThan(0);
    expect(s.events.length).toBeLessThanOrEqual(200);
    expect(s.events.every((e) => e.title.startsWith("message numéro"))).toBe(true);
  });

  it("plus de 200 événements : envoi par morceaux, le relevé suivant continue sans attendre", async () => {
    const f = join(home, "projects", "D--APP-Mon-Projet", "88888888-aaaa-bbbb-cccc-dddddddddddd.jsonl");
    writeFileSync(f, "");
    serverCursors["88888888-aaaa-bbbb-cccc-dddddddddddd"] = 0;
    for (let i = 0; i < 450; i++) appendFileSync(f, asst([{ type: "text", text: `m${i}` }]));
    const agent = makeAgent();
    const seen = [];
    for (let i = 0; i < 4; i++) {
      const before = posts().length;
      const r = await agent.cycle();
      const s = posts().slice(before).flatMap((p) => p.body.sessions).find((x) => x.sessionId.startsWith("88888888"));
      if (s) seen.push(...s.events.map((e) => e.title));
      if (!r.more) break;
    }
    expect(seen).toEqual(Array.from({ length: 450 }, (_, i) => `m${i}`));
  });

  it("ce qui part du PC : ni contenu de fichier, ni sortie de commande, ni secret", async () => {
    appendFileSync(
      transcript,
      asst([{ type: "tool_use", id: "t9", name: "Bash", input: { command: "cat .env" } }]) +
        line({ type: "user", cwd: CWD, message: { content: [{ type: "tool_result", tool_use_id: "t9", content: "DB_PASSWORD=hunter2hunter2\nCONTENU DU FICHIER .env" }] } }) +
        asst([{ type: "text", text: "La clé est ghp_abcdefghijklmnopqrstuvwxyz0123456789" }]),
    );
    await makeAgent().cycle();
    const sent = JSON.stringify(posts()[0].body);
    expect(sent).not.toContain("hunter2");
    expect(sent).not.toContain("CONTENU DU FICHIER");
    expect(sent).not.toContain("ghp_abcdef");
  });

  it("--dry-run : n'appelle jamais le dashboard", async () => {
    const out = [];
    const r = await makeAgent({ dryRun: true, log: (m) => out.push(m) }).cycle();
    expect(r.sent).toBe(1);
    expect(requests).toEqual([]);
    expect(out.join("\n")).toContain(SID);
  });

  it("dashboard injoignable ou jeton refusé : erreur claire, jamais le jeton", async () => {
    respond = () => new Response("{}", { status: 401 });
    await expect(makeAgent().cycle()).rejects.toThrow(/jeton refusé/);
    respond = () => {
      throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
    };
    await expect(makeAgent().cycle()).rejects.toThrow(/injoignable.*ECONNREFUSED/);
  });
});

describe("ligne de commande", () => {
  it("options", () => {
    expect(parseArgs([])).toEqual({ watch: false, dryRun: false, interval: 5 });
    expect(parseArgs(["--watch", "--interval", "10", "--dry-run"])).toEqual({ watch: true, dryRun: true, interval: 10 });
    expect(parseArgs(["--interval=2"]).interval).toBe(2);
    expect(parseArgs(["--interval", "0"]).error).toBeTruthy();
    expect(parseArgs(["--bidon"]).error).toBeTruthy();
  });
  it("jeton manquant : code 2 ; mauvaise option : code 2", async () => {
    const errs = [];
    const home = mkdtempSync(join(tmpdir(), "mc-cfg-"));
    try {
      expect(await main({ argv: [], env: { MC_SESSIONS_CONFIG: join(home, "absent.json"), CLAUDE_HOME: home }, logError: (m) => errs.push(m) })).toBe(2);
      expect(errs.join()).toContain("INGEST_TOKEN");
      expect(await main({ argv: ["--x"], env: {}, logError: () => {} })).toBe(2);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
  it("jeton lu dans le fichier de configuration ; un relevé complet passe par main()", async () => {
    const home = mkdtempSync(join(tmpdir(), "mc-cfg-"));
    try {
      writeFileSync(join(home, "cfg.json"), JSON.stringify({ url: "http://exemple:3200/", token: "du-fichier" }));
      const calls = [];
      const out = [];
      const code = await main({
        argv: [],
        env: { MC_SESSIONS_CONFIG: join(home, "cfg.json"), CLAUDE_HOME: home },
        log: (m) => out.push(m),
        agentDeps: {
          fetchFn: async (url, init) => (calls.push([url, init.headers.Authorization]), new Response(JSON.stringify({ cursors: {} }), { status: 200 })),
          procs: async () => new Map(),
        },
      });
      expect(code).toBe(0);
      expect(calls[0]).toEqual(["http://exemple:3200/api/ingest/sessions", "Bearer du-fichier"]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
