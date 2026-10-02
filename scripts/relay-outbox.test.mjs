import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSendArgs, parseArgs, shortError, splitCommand, validateMessage } from "./relay-outbox.mjs";

const SCRIPT = fileURLToPath(new URL("./relay-outbox.mjs", import.meta.url));

describe("logique pure", () => {
  it("découpe OPENCLAW_CMD sur les espaces", () => {
    expect(splitCommand("docker exec openclaw-openclaw-gateway-1 openclaw")).toEqual(["docker", "exec", "openclaw-openclaw-gateway-1", "openclaw"]);
    expect(splitCommand("openclaw")).toEqual(["openclaw"]);
    expect(splitCommand('node "C:\\Mes Outils\\oc.mjs"')).toEqual(["node", "C:\\Mes Outils\\oc.mjs"]);
  });
  it("garde le texte comme UN seul argument", () => {
    const text = "🔴 Email urgent\nde Jean : « bonjour ; rm -rf / »  --json";
    const args = buildSendArgs("+224600000001", text);
    expect(args).toEqual(["message", "send", "--channel", "whatsapp", "--target", "+224600000001", "--message", text, "--json"]);
  });
  it("valide les messages", () => {
    expect(validateMessage({ id: "1", to: "+224600000001", text: "salut" })).toBeNull();
    expect(validateMessage({ to: "+224", text: "x" })).toMatch(/identifiant/);
    expect(validateMessage({ id: "1", to: "--help", text: "x" })).toMatch(/destinataire/);
    expect(validateMessage({ id: "1", to: "+224", text: "  " })).toMatch(/texte/);
  });
  it("réduit l'erreur à une ligne sans secret", () => {
    expect(shortError("a\nboom avec tok123 dedans\n", "tok123")).toBe("boom avec *** dedans");
    expect(shortError("", undefined)).toBe("échec de l'envoi");
    expect(shortError("x".repeat(1000)).length).toBe(300);
  });
  it("lit les options", () => {
    expect(parseArgs(["--dry-run"])).toEqual({ dryRun: true });
    expect(parseArgs([])).toEqual({ dryRun: false });
    expect(parseArgs(["--bidon"]).error).toBeTruthy();
  });
});

// ───────────────────────── intégration ─────────────────────────

// Faux openclaw : journalise ses arguments (JSON) ; échoue si le texte contient « ECHEC ».
const FAKE_OPENCLAW = String.raw`
import { appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
appendFileSync(join(dir, "sent.log"), JSON.stringify(args) + "\n");
if ((args[args.indexOf("--message") + 1] ?? "").includes("ECHEC")) { process.stderr.write("Error: WhatsApp non connecté\nprofondeur 2\n"); process.exit(3); }
console.log(JSON.stringify({ ok: true }));
`;

let dir;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "relay-oc-"));
  writeFileSync(join(dir, "fake-openclaw.mjs"), FAKE_OPENCLAW);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function startStub(messages, { failAck = false } = {}) {
  const seen = { gets: 0, acks: [], auth: [] };
  const server = createServer((req, res) => {
    seen.auth.push(req.headers.authorization);
    if (req.headers.authorization !== "Bearer secret-token-xyz") {
      res.writeHead(401).end("{}");
      return;
    }
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("Content-Type", "application/json");
      if (req.url !== "/api/ingest/outbox") return res.writeHead(404).end("{}");
      if (req.method === "GET") {
        seen.gets++;
        res.end(JSON.stringify({ messages }));
      } else if (failAck) {
        res.writeHead(500).end("boom");
      } else {
        seen.acks.push(JSON.parse(body));
        res.end(JSON.stringify({ ok: true }));
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { seen, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

function run(args, env) {
  return new Promise((resolveP) => {
    execFile(process.execPath, [SCRIPT, ...args], { env: { ...process.env, INGEST_TOKEN: "", DASHBOARD_URL: "", OPENCLAW_CMD: "", ...env }, timeout: 60_000 }, (err, stdout, stderr) => {
      resolveP({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
}
const ocEnv = () => ({ OPENCLAW_CMD: `node "${join(dir, "fake-openclaw.mjs")}"` });
const sent = () => {
  try {
    return readFileSync(join(dir, "sent.log"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
};
const reset = () => writeFileSync(join(dir, "sent.log"), "");

describe("relay-outbox (intégration, faux openclaw)", () => {
  it("envoie chaque message puis l'acquitte, un échec n'arrête pas les suivants", async () => {
    reset();
    const msgs = [
      { id: "m1", to: "+224600000001", text: "🔴 Email urgent de Jean\nObjet : contrat" },
      { id: "m2", to: "+224600000001", text: "ECHEC volontaire" },
      { id: "m3", to: "+224600000002", text: "Tâche en retard" },
    ];
    const stub = await startStub(msgs);
    try {
      const r = await run([], { ...ocEnv(), DASHBOARD_URL: stub.url + "/", INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code, r.stderr).toBe(0);
      expect(new Set(stub.seen.auth)).toEqual(new Set(["Bearer secret-token-xyz"]));
      expect(sent()).toEqual(msgs.map((m) => ["message", "send", "--channel", "whatsapp", "--target", m.to, "--message", m.text, "--json"]));
      expect(stub.seen.acks).toEqual([
        { id: "m1", ok: true },
        { id: "m2", ok: false, error: "profondeur 2" },
        { id: "m3", ok: true },
      ]);
      expect(r.stdout).toContain("Bilan : 2 envoyé(s), 1 en échec.");
      expect(r.stdout + r.stderr).not.toContain("secret-token-xyz");
    } finally {
      await stub.close();
    }
  });

  it("message invalide : acquitté en échec sans lancer openclaw", async () => {
    reset();
    const stub = await startStub([{ id: "bad", to: "--help", text: "x" }]);
    try {
      const r = await run([], { ...ocEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code).toBe(0);
      expect(sent()).toHaveLength(0);
      expect(stub.seen.acks).toEqual([{ id: "bad", ok: false, error: "destinataire invalide" }]);
    } finally {
      await stub.close();
    }
  });

  it("aucun message → sortie silencieuse, code 0", async () => {
    reset();
    const stub = await startStub([]);
    try {
      const r = await run([], { ...ocEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r).toEqual({ code: 0, stdout: "", stderr: "" });
      expect(stub.seen.gets).toBe(1);
      expect(sent()).toHaveLength(0);
    } finally {
      await stub.close();
    }
  });

  it("--dry-run liste sans envoyer ni acquitter", async () => {
    reset();
    const stub = await startStub([{ id: "m1", to: "+224600000001", text: "Salut" }]);
    try {
      const r = await run(["--dry-run"], { ...ocEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("m1 → +224600000001 : Salut");
      expect(sent()).toHaveLength(0);
      expect(stub.seen.acks).toHaveLength(0);
    } finally {
      await stub.close();
    }
  });

  it("openclaw introuvable → acquitté en échec", async () => {
    const stub = await startStub([{ id: "m1", to: "+224600000001", text: "Salut" }]);
    try {
      const r = await run([], { OPENCLAW_CMD: "commande-qui-nexiste-pas", DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code).toBe(0);
      expect(stub.seen.acks).toEqual([{ id: "m1", ok: false, error: "commande introuvable : commande-qui-nexiste-pas" }]);
    } finally {
      await stub.close();
    }
  });

  it("acquittement impossible → code 1", async () => {
    reset();
    const stub = await startStub([{ id: "m1", to: "+224600000001", text: "Salut" }], { failAck: true });
    try {
      const r = await run([], { ...ocEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "secret-token-xyz" });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("acquittement impossible");
    } finally {
      await stub.close();
    }
  });

  it("jeton absent → erreur claire, code 2, aucune requête", async () => {
    const stub = await startStub([{ id: "m1", to: "+224600000001", text: "Salut" }]);
    try {
      const r = await run([], { ...ocEnv(), DASHBOARD_URL: stub.url });
      expect(r.code).toBe(2);
      expect(r.stderr).toContain("INGEST_TOKEN manquant");
      expect(stub.seen.gets).toBe(0);
    } finally {
      await stub.close();
    }
  });

  it("mauvais jeton → code 1 sans l'afficher", async () => {
    const stub = await startStub([]);
    try {
      const r = await run([], { ...ocEnv(), DASHBOARD_URL: stub.url, INGEST_TOKEN: "mauvais-jeton" });
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("401");
      expect(r.stdout + r.stderr).not.toContain("mauvais-jeton");
    } finally {
      await stub.close();
    }
  });

  it("dashboard injoignable → code 1", async () => {
    const stub = await startStub([]);
    const url = stub.url;
    await stub.close();
    const r = await run([], { ...ocEnv(), DASHBOARD_URL: url, INGEST_TOKEN: "secret-token-xyz" });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("injoignable");
  });
});
