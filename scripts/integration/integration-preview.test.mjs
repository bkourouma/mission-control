import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  DEFAULT_PORT_RANGE,
  clipLog,
  checkPackageManager,
  detectCommands,
  isPortFree,
  loopbackUrls,
  maskSecrets,
  parsePortRange,
  pickFreePort,
  previewEnv,
  releasePid,
  runStep,
  startServer,
  stopProcessTree,
  trackedPids,
  waitForHttp,
} from "./preview.mjs";

const NODE = `"${process.execPath}"`;
const tmp = mkdtempSync(join(tmpdir(), "mc-preview-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const isDead = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};
const waitDead = async (pid, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !isDead(pid)) await new Promise((r) => setTimeout(r, 50));
  return isDead(pid);
};
const portFreeNow = (port) =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(false));
    s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
  });
const get = (url) =>
  new Promise((resolve, reject) => {
    http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });

describe("parsePortRange", () => {
  it("accepte une plage valide, avec espaces", () => {
    expect(parsePortRange("4100-4199")).toEqual({ min: 4100, max: 4199 });
    expect(parsePortRange("  5000 - 5010 ")).toEqual({ min: 5000, max: 5010 });
    expect(parsePortRange("1024-1024")).toEqual({ min: 1024, max: 1024 });
    expect(parsePortRange("65000-65535")).toEqual({ min: 65000, max: 65535 });
  });
  it("retombe sur la plage par défaut si invalide", () => {
    for (const raw of [undefined, null, "", "abc", "4100", "4199-4100", "80-90", "60000-70000", "2000-3001", "1-", 42]) {
      expect(parsePortRange(raw)).toEqual(DEFAULT_PORT_RANGE);
    }
  });
  it("accepte exactement 1000 ports", () => {
    expect(parsePortRange("2000-2999")).toEqual({ min: 2000, max: 2999 });
  });
});

describe("pickFreePort", () => {
  it("écarte 4190 même s'il est libre, car les sondes Fetch l'interdisent", async () => {
    expect(await pickFreePort({ min: 4190, max: 4191 }, { isFree: async () => true })).toBe(4191);
    await expect(pickFreePort({ min: 4190, max: 4190 }, { isFree: async () => true })).rejects.toThrow("Aucun port libre");
  });
  it("refuse une plage entière de ports interdits par Fetch", async () => {
    await expect(pickFreePort({ min: 6665, max: 6669 }, { isFree: async () => true })).rejects.toThrow("Aucun port libre");
  });
  it("lève si la plage est pleine", async () => {
    await expect(pickFreePort({ min: 4100, max: 4103 }, { isFree: async () => false })).rejects.toThrow(
      "Aucun port libre dans la plage 4100-4103",
    );
  });
  it("trouve l'unique port libre", async () => {
    for (let i = 0; i < 10; i++) {
      expect(await pickFreePort({ min: 4100, max: 4109 }, { isFree: async (p) => p === 4107 })).toBe(4107);
    }
  });
  it("évite un port réellement occupé", async () => {
    const srv = net.createServer();
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const busy = srv.address().port;
    try {
      // Le voisin n'est pas vérifié pour de vrai : son état dépend de la machine, seul `busy` est tenu par ce test.
      // Un port éphémère (> 10080) ne peut pas figurer dans la liste des ports interdits par Fetch.
      const isFree = async (p) => (p === busy ? isPortFree(p) : true);
      const neighbour = busy < 65535 ? busy + 1 : busy - 1;
      const range = busy < 65535 ? { min: busy, max: neighbour } : { min: neighbour, max: busy };
      expect(await pickFreePort(range, { isFree })).toBe(neighbour);
      await expect(pickFreePort({ min: busy, max: busy })).rejects.toThrow("Aucun port libre");
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });
});

describe("maskSecrets / clipLog", () => {
  it("masque les jetons et valeurs sensibles", () => {
    const gh = "ghp_" + "a".repeat(30);
    const pat = "github_pat_" + "B".repeat(30);
    const ant = "sk-ant-" + "x1".repeat(15);
    const out = maskSecrets(
      [
        `jeton ${gh} fin`,
        pat,
        ant,
        "Authorization: Bearer abcdef1234567890",
        "INGEST_TOKEN=valeur-secrete",
        "MOT_DE_PASSE: \"mon mot de passe\"",
        "api_key = abc123",
        "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----",
        "texte normal",
      ].join("\n"),
    );
    for (const s of [gh, pat, ant, "abcdef1234567890", "valeur-secrete", "mon mot de passe", "abc123", "MIIabc"]) {
      expect(out).not.toContain(s);
    }
    expect(out).toContain("[masqué]");
    expect(out).toContain("texte normal");
  });
  it("tronque en gardant le début (1/4) et la fin (3/4)", () => {
    const text = "A".repeat(1000) + "B".repeat(9000);
    const out = clipLog(text, 400);
    expect(out.startsWith("A".repeat(100))).toBe(true);
    expect(out.endsWith("B".repeat(300))).toBe(true);
    expect(out).toContain("\n[… 9600 caractères omis …]\n");
    expect(out.length).toBeLessThan(450);
  });
  it("ne touche pas un texte court et masque avant de tronquer", () => {
    expect(clipLog("court")).toBe("court");
    expect(clipLog("TOKEN=abc " + "z".repeat(10000), 100)).not.toContain("abc");
  });
});

describe("loopbackUrls", () => {
  const lookup = (list) => async () => list;
  it("127.0.0.1 pour tout hôte autre que localhost", async () => {
    expect(await loopbackUrls("127.0.0.1", 4100)).toEqual(["http://127.0.0.1:4100"]);
    expect(await loopbackUrls("exemple.com", 4100, { lookup: lookup([{ address: "93.184.216.34", family: 4 }]) })).toEqual(["http://127.0.0.1:4100"]);
  });
  it("localhost : adresses de boucle locale dans l'ordre de la résolution (::1 d'abord sous Linux)", async () => {
    const urls = await loopbackUrls("localhost", 4101, {
      lookup: lookup([
        { address: "::1", family: 6 },
        { address: "127.0.0.1", family: 4 },
        { address: "10.0.0.5", family: 4 },
      ]),
    });
    expect(urls).toEqual(["http://[::1]:4101", "http://127.0.0.1:4101"]);
  });
  it("localhost : résolution vide, hors boucle locale ou en échec → 127.0.0.1", async () => {
    expect(await loopbackUrls("localhost", 4102, { lookup: lookup([]) })).toEqual(["http://127.0.0.1:4102"]);
    expect(await loopbackUrls("localhost", 4102, { lookup: lookup([{ address: "192.168.1.2", family: 4 }]) })).toEqual(["http://127.0.0.1:4102"]);
    const enEchec = async () => {
      throw new Error("ENOTFOUND");
    };
    expect(await loopbackUrls("localhost", 4102, { lookup: enEchec })).toEqual(["http://127.0.0.1:4102"]);
  });
});

describe("waitForHttp", () => {
  it("essaie chaque adresse et rend celle qui répond", async () => {
    const srv = http.createServer((q, s) => s.end("ok"));
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const port = srv.address().port;
    const refusee = await pickFreePort({ min: 4100, max: 4199 });
    try {
      const r = await waitForHttp([`http://127.0.0.1:${refusee}/`, `http://127.0.0.1:${port}/`], { timeoutMs: 3000, intervalMs: 50 });
      expect(r).toMatchObject({ ok: true, status: 200, url: `http://127.0.0.1:${port}/`, reason: null });
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });
});

describe("detectCommands", () => {
  const next = { dependencies: { next: "16" }, scripts: { build: "next build", start: "next start" } };
  it("transmet la version epinglee de pnpm et ignore les suffixes d'integrite", () => {
    const r = detectCommands({ pkg: { ...next, packageManager: "pnpm@9.12.0+sha512.abc" }, files: ["pnpm-lock.yaml"] });
    expect(r.packageManager).toEqual({ name: "pnpm", version: "9.12.0" });
    const custom = detectCommands({ pkg: next, files: ["pnpm-lock.yaml"], overrides: { install: "node installer.mjs" } });
    expect(custom.packageManager).toBeNull();
  });
  it("Next.js", () => {
    const r = detectCommands({ pkg: next, files: ["package-lock.json", "next.config.ts"], port: 4123 });
    expect(r.kind).toBe("next");
    expect(r.install).toBe("npm ci --no-audit --no-fund");
    expect(r.build).toBe("npm run build");
    // localhost : sur 127.0.0.1, une réécriture du proxy Next (« / » → « /fr ») part en requête externe et boucle en 308.
    expect(r.start).toBe("npx next start -H localhost -p 4123");
    expect(r.host).toBe("localhost");
    expect(r.source).toEqual({ install: "detecte", build: "detecte", start: "detecte" });
    expect(r.notes.join(" ")).toContain("Next.js détecté");
  });
  it("Next.js : start personnalisé quand même forcé, gabarit {port} conservé sans port", () => {
    const r = detectCommands({
      pkg: { ...next, scripts: { build: "next build", start: "node server.js" } },
      files: [],
    });
    expect(r.start).toContain("{port}");
    expect(r.install).toBe("npm install --no-audit --no-fund");
    expect(r.notes.join(" ")).toContain("port imposé");
  });
  it("Next.js : une commande de démarrage imposée garde 127.0.0.1", () => {
    const r = detectCommands({ pkg: next, files: [], overrides: { start: "node server.js -p {port}" }, port: 4124 });
    expect(r.start).toBe("node server.js -p 4124");
    expect(r.host).toBe("127.0.0.1");
  });
  it("Vite et Astro", () => {
    const vite = detectCommands({ pkg: { devDependencies: { vite: "5" }, scripts: { build: "vite build" } }, files: ["pnpm-lock.yaml"], port: 4101 });
    expect(vite.kind).toBe("vite");
    expect(vite.install).toBe("pnpm install --frozen-lockfile");
    expect(vite.build).toBe("pnpm run build");
    expect(vite.start).toBe("npx vite preview --host 127.0.0.1 --port 4101 --strictPort");
    expect(vite.host).toBe("127.0.0.1");
    const astro = detectCommands({ pkg: { dependencies: { astro: "4" }, scripts: { build: "astro build" } }, files: ["yarn.lock"], port: 4102 });
    expect(astro.kind).toBe("astro");
    expect(astro.install).toBe("yarn install --frozen-lockfile");
    expect(astro.build).toBe("yarn build");
    expect(astro.start).toBe("npx astro preview --host 127.0.0.1 --port 4102");
  });
  it("bun", () => {
    const r = detectCommands({ pkg: { scripts: { start: "x" } }, files: ["bun.lockb"] });
    expect(r.install).toBe("bun install --frozen-lockfile");
  });
  it("Node avec start, sans build", () => {
    const r = detectCommands({ pkg: { scripts: { start: "node app.js" } }, files: ["package-lock.json"], port: 4110 });
    expect(r.kind).toBe("node");
    expect(r.build).toBeNull();
    expect(r.source.build).toBe("aucun");
    expect(r.start).toBe("npm start");
  });
  it("statique sans package.json", () => {
    const r = detectCommands({ pkg: null, files: ["index.html"], staticServerPath: "/x/static.mjs", port: 4120 });
    expect(r.kind).toBe("static");
    expect(r.install).toBeNull();
    expect(r.build).toBeNull();
    expect(r.source.install).toBe("aucun");
    expect(r.start).toBe('node "/x/static.mjs" auto 4120');
    expect(r.notes.join(" ")).toContain("aucun package.json");
  });
  it("statique avec package.json sans start", () => {
    const r = detectCommands({ pkg: { name: "s" }, files: [], staticServerPath: "/x/s.mjs", port: 4121 });
    expect(r.kind).toBe("static");
    expect(r.install).toBe("npm install --no-audit --no-fund");
    expect(r.start).toBe('node "/x/s.mjs" auto 4121');
  });
  it("surcharges et notes", () => {
    const r = detectCommands({
      pkg: next,
      files: ["package-lock.json"],
      overrides: { install: "npm i", build: "make", start: "serve -l {port}" },
      port: 4130,
    });
    expect(r).toMatchObject({ install: "npm i", build: "make", start: "serve -l 4130" });
    expect(r.source).toEqual({ install: "parametre", build: "parametre", start: "parametre" });
    const r2 = detectCommands({ pkg: next, files: [], overrides: { start: "node s.js", build: "" } });
    expect(r2.start).toBe("node s.js");
    expect(r2.source.build).toBe("detecte");
    expect(r2.notes.join(" ")).toContain("ne contient pas {port}");
  });
  it("statique sans chemin de serveur : erreur claire", () => {
    expect(() => detectCommands({ pkg: null, files: [] })).toThrow("staticServerPath");
  });
});

describe("checkPackageManager", () => {
  it("explique un outil absent avant de lancer l'installation du site", async () => {
    const r = await checkPackageManager({ name: "pnpm", version: "9.12.0" }, {
      run: async (_name, command) => { expect(command).toBe("pnpm --version"); return { ok: false, exitCode: 127, logExcerpt: "pnpm: not found" }; },
    });
    expect(r.ok).toBe(false);
    expect(r.logExcerpt).toContain("Reconstruisez l'image");
  });
  it("refuse une version differente de packageManager", async () => {
    const r = await checkPackageManager({ name: "pnpm", version: "9.12.0" }, { run: async () => ({ ok: true, logExcerpt: "10.14.0\n" }) });
    expect(r.ok).toBe(false);
    expect(r.logExcerpt).toContain("attendue 9.12.0");
  });
  it("accepte la version du depot, ou un outil sans version imposee", async () => {
    const run = async () => ({ ok: true, logExcerpt: "9.12.0\n" });
    expect((await checkPackageManager({ name: "pnpm", version: "9.12.0" }, { run })).ok).toBe(true);
    expect((await checkPackageManager({ name: "npm", version: null }, { run })).ok).toBe(true);
    expect((await checkPackageManager(null, { run: () => { throw new Error("ne doit pas etre appele"); } })).ok).toBe(true);
  });
});

describe("previewEnv", () => {
  it("liste blanche, rien de sensible, valeurs imposées", () => {
    const base = {
      PATH: "/bin",
      HOME: "/h",
      INGEST_TOKEN: "t",
      GH_TOKEN: "g",
      ANTHROPIC_API_KEY: "k",
      AWS_SECRET_ACCESS_KEY: "s",
      NODE_OPTIONS: "--inspect",
      PORT: "1",
      NODE_ENV: "development",
      VERCEL_ENV: "preview",
      npm_config_cache: "/c",
      npm_config__authToken: "zzz",
      AUTRE: "x",
    };
    const env = previewEnv({ port: 4150, base });
    expect(env).toMatchObject({
      PATH: "/bin",
      HOME: "/h",
      npm_config_cache: "/c",
      CI: "1",
      HOST: "127.0.0.1",
      HOSTNAME: "127.0.0.1",
      PORT: "4150",
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NEXT_TELEMETRY_DISABLED: "1",
      ASTRO_TELEMETRY_DISABLED: "1",
    });
    expect(Object.keys(env).filter((k) => /TOKEN|KEY|SECRET/i.test(k))).toEqual([]);
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.AUTRE).toBeUndefined();
  });
  it("extra est de confiance", () => {
    expect(previewEnv({ port: 1, base: {}, extra: { NODE_ENV: "development", VERCEL_ENV: "development", MON_TOKEN: "ok" } })).toMatchObject({
      NODE_ENV: "development",
      VERCEL_ENV: "development",
      MON_TOKEN: "ok",
    });
  });
});

describe("previewEnv : HOME jetable", () => {
  it("remplace HOME et garde le cache npm du compte réel", () => {
    const env = previewEnv({ port: 1, base: { HOME: "/home/reel", PATH: "/bin" }, home: "/tmp/jetable", packageManager: "pnpm" });
    expect(env.HOME).toBe("/tmp/jetable");
    expect(env.npm_config_cache).toMatch(/home[\/]reel[\/].npm$|.npm$/);
    expect(env.npm_config_cache).not.toContain("jetable");
    expect(env.npm_config_store_dir).toBe(join(env.npm_config_cache, "pnpm-store"));
    expect(env.npm_config_store_dir).not.toContain("jetable");
  });
  it("respecte un cache npm déjà configuré, sous les deux orthographes", () => {
    expect(previewEnv({ port: 1, base: { HOME: "/h", npm_config_cache: "/c1" }, home: "/j" }).npm_config_cache).toBe("/c1");
    const env = previewEnv({ port: 1, base: { HOME: "/h", NPM_CONFIG_CACHE: "/c2" }, home: "/j", packageManager: "pnpm" });
    expect(env.npm_config_cache).toBe("/c2");
    expect(env.npm_config_store_dir).toBe(join("/c2", "pnpm-store"));
    expect(Object.keys(env).filter((k) => k.toUpperCase() === "NPM_CONFIG_CACHE")).toEqual(["npm_config_cache"]);
  });
  it("sans home : comportement inchangé", () => {
    expect(previewEnv({ port: 1, base: { HOME: "/h" } }).HOME).toBe("/h");
    expect(previewEnv({ port: 1, base: { HOME: "/h" }, home: "/j", packageManager: "npm" }).npm_config_store_dir).toBeUndefined();
  });
});

describe("maskSecrets : adresses avec identifiants", () => {
  it("masque utilisateur:mot de passe dans une URL", () => {
    expect(maskSecrets("fatal: unable to access 'https://bob:s3cret@github.com/org/site.git/'")).toBe("fatal: unable to access 'https://[masqué]@github.com/org/site.git/'");
    expect(maskSecrets("git@github.com:org/site.git et https://github.com/org/site")).toBe("git@github.com:org/site.git et https://github.com/org/site");
  });
});

describe("runStep", () => {
  it("réussit", async () => {
    const r = await runStep("ok", `${NODE} -e "console.log('bonjour')"`, { cwd: tmp, env: process.env, timeoutMs: 5000 });
    expect(r).toMatchObject({ name: "ok", ok: true, exitCode: 0, timedOut: false });
    expect(r.logExcerpt).toContain("bonjour");
    expect(trackedPids()).toEqual([]);
  });
  it("code non nul", async () => {
    const r = await runStep("ko", `${NODE} -e "console.error('oups');process.exit(3)"`, { cwd: tmp, env: process.env, timeoutMs: 5000 });
    expect(r.ok).toBe(false);
    expect(r.exitCode).toBe(3);
    expect(r.logExcerpt).toContain("oups");
  });
  it("commande introuvable : ne lève pas", async () => {
    const r = await runStep("x", "commande-qui-nexiste-pas-xyz", { cwd: tmp, env: process.env, timeoutMs: 5000 });
    expect(r.ok).toBe(false);
  });
  it("expiration : arrête le processus", async () => {
    const script = join(tmp, "dort.cjs");
    writeFileSync(script, `require("fs").writeFileSync(${JSON.stringify(join(tmp, "dort.pid"))}, String(process.pid));setTimeout(()=>{},30000);`);
    const r = await runStep("lent", `${NODE} "${script}"`, { cwd: tmp, env: process.env, timeoutMs: 700 });
    expect(r.timedOut).toBe(true);
    expect(r.ok).toBe(false);
    expect(r.durationMs).toBeLessThan(5000);
    const { readFileSync } = await import("node:fs");
    const childPid = Number(readFileSync(join(tmp, "dort.pid"), "utf8"));
    expect(await waitDead(childPid)).toBe(true);
  });
});

const SERVER_JS = `require("http").createServer((q,s)=>{s.end("ok")}).listen(Number(process.env.PORT),"127.0.0.1");`;

describe("startServer", () => {
  it("refuse explicitement un port interdit par Fetch avant de lancer un processus", async () => {
    const result = await startServer(`${NODE} -e "process.exit(0)"`, { cwd: tmp, env: process.env, port: 4190, logFile: join(tmp, "port-interdit.log") });
    expect(result.ok).toBe(false);
    expect(result.pid).toBeNull();
    expect(result.error).toContain("Port 4190 interdit par Fetch");
  });
  it("démarre, répond, puis s'arrête proprement (stop idempotent)", async () => {
    const script = join(tmp, "serveur.cjs");
    writeFileSync(script, SERVER_JS);
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const s = await startServer(`${NODE} "${script}"`, {
      cwd: tmp,
      env: { ...process.env, PORT: String(port) },
      port,
      logFile: join(tmp, "logs", "serveur.log"),
      readyTimeoutMs: 8000,
    });
    expect(s.ok).toBe(true);
    expect(s.url).toBe(`http://127.0.0.1:${port}`);
    expect(await get(s.url)).toBe(200);
    expect(trackedPids()).toContain(s.pid);
    await s.stop();
    await s.stop();
    expect(await waitDead(s.pid)).toBe(true);
    expect(trackedPids()).not.toContain(s.pid);
    let free = false;
    for (let i = 0; i < 20 && !free; i++) {
      free = await portFreeNow(port);
      if (!free) await new Promise((r) => setTimeout(r, 100));
    }
    expect(free).toBe(true);
  }, 20000);

  it("sonde les adresses réelles de localhost quand l'hôte demandé est localhost (Next.js), 127.0.0.1 pour tout autre hôte", async () => {
    const script = join(tmp, "serveur-localhost.cjs");
    writeFileSync(script, `require("http").createServer((q,s)=>{s.end("ok")}).listen(Number(process.env.PORT),"localhost");`);
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const s = await startServer(`${NODE} "${script}"`, {
      cwd: tmp,
      env: { ...process.env, PORT: String(port) },
      port,
      host: "localhost",
      logFile: join(tmp, "logs", "serveur-localhost.log"),
      readyTimeoutMs: 8000,
    });
    try {
      expect(s.ok).toBe(true);
      // Sous Linux, un serveur qui écoute sur « localhost » n'est souvent joignable que par ::1.
      expect([`http://[::1]:${port}`, `http://127.0.0.1:${port}`]).toContain(s.url);
      expect(await get(s.url)).toBe(200);
    } finally {
      await s.stop();
    }
    const autre = await startServer(`${NODE} -e "console.log('rien')"`, {
      cwd: tmp,
      env: process.env,
      port,
      host: "exemple.com",
      logFile: join(tmp, "logs", "autre.log"),
      readyTimeoutMs: 3000,
    });
    expect(autre.url).toBe(`http://127.0.0.1:${port}`);
  }, 20000);

  it("échoue si le processus sort aussitôt", async () => {
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const s = await startServer(`${NODE} -e "console.log('rien')"`, {
      cwd: tmp,
      env: process.env,
      port,
      logFile: join(tmp, "sortie.log"),
      readyTimeoutMs: 5000,
    });
    expect(s.ok).toBe(false);
    expect(s.error).toContain("le serveur s'est arrêté (code 0) avant d'être prêt");
    expect(s.logExcerpt).toContain("rien");
  }, 15000);

  it("échoue et arrête le processus si le port n'ouvre jamais", async () => {
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const s = await startServer(`${NODE} -e "setTimeout(()=>{},30000)"`, {
      cwd: tmp,
      env: process.env,
      port,
      logFile: join(tmp, "muet.log"),
      readyTimeoutMs: 800,
    });
    expect(s.ok).toBe(false);
    expect(s.error).toContain("délai dépassé");
    expect(await waitDead(s.pid)).toBe(true);
  }, 15000);
});

describe("startServer : port déjà occupé et suivi des PID", () => {
  it("ne déclare pas « prêt » quand un AUTRE processus répond sur le port (le serveur lancé meurt sur EADDRINUSE)", async () => {
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const intrus = http.createServer((req, res) => res.end("intrus"));
    await new Promise((r) => intrus.listen(port, "127.0.0.1", r));
    try {
      const script = join(tmp, "serveur-occupe.cjs");
      writeFileSync(script, `require("http").createServer((q, r) => r.end("moi")).listen(${port}, "127.0.0.1");`);
      const s = await startServer(`${NODE} "${script}"`, { cwd: tmp, env: process.env, port, logFile: join(tmp, "occupe.log"), readyTimeoutMs: 20000, readyGraceMs: 2500 });
      expect(s.ok).toBe(false);
      expect(s.error).toMatch(/occupé|arrêté/);
      expect(await waitDead(s.pid)).toBe(true);
      expect(trackedPids()).not.toContain(s.pid);
    } finally {
      await new Promise((r) => intrus.close(r));
    }
  }, 30000);

  it("isPortFree voit un port occupé", async () => {
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const srv = net.createServer();
    await new Promise((r) => srv.listen(port, "127.0.0.1", r));
    expect(await isPortFree(port)).toBe(false);
    await new Promise((r) => srv.close(r));
    expect(await isPortFree(port)).toBe(true);
  });

  it("un serveur détaché reste suivi jusqu'à releasePid", async () => {
    const port = await pickFreePort({ min: 4100, max: 4199 });
    const script = join(tmp, "serveur-detache.cjs");
    writeFileSync(script, `require("http").createServer((q, r) => r.end("ok")).listen(${port}, "127.0.0.1");`);
    const s = await startServer(`${NODE} "${script}"`, { cwd: tmp, env: process.env, port, logFile: join(tmp, "detache.log"), detach: true });
    try {
      expect(s.ok).toBe(true);
      expect(trackedPids()).toContain(s.pid);
      releasePid(s.pid);
      expect(trackedPids()).not.toContain(s.pid);
    } finally {
      await stopProcessTree(s.pid);
    }
    expect(await waitDead(s.pid)).toBe(true);
  }, 30000);
});

describe("stopProcessTree", () => {
  it("refuse les PID invalides", async () => {
    for (const pid of [1, 0, -5, 1.5, NaN, "12", undefined]) {
      await expect(stopProcessTree(pid)).rejects.toThrow("PID invalide");
    }
  });
  it("est silencieux pour un PID disparu", async () => {
    await expect(stopProcessTree(2_000_000_000)).resolves.toBeUndefined();
  });
});

describe("maskSecrets : options, Basic, jetons npm", () => {
  it("masque --token / --password / --secret / --api-key / --auth (espace ou =)", () => {
    expect(maskSecrets("deploy --token abc123 --x")).toBe("deploy --token [masqué] --x");
    expect(maskSecrets("deploy --password=hunter2")).toBe("deploy --password=[masqué]");
    expect(maskSecrets("cli --secret 'a b c' --api-key k1 --auth z")).toBe("cli --secret [masqué] --api-key [masqué] --auth [masqué]");
  });
  it("masque Authorization: Basic et les jetons npm", () => {
    expect(maskSecrets("Authorization: Basic dXNlcjpwYXNz")).toBe("Authorization: Basic [masqué]");
    expect(maskSecrets("x npm_" + "a1B2".repeat(9) + " y")).toBe("x [masqué] y");
  });
  it("faux positifs : le texte ordinaire ne change pas", () => {
    for (const t of ["token de session expiré", "Basic configuration requise", "mot de passe oublié", "--tokenizer fast", "npm_config_cache"]) expect(maskSecrets(t)).toBe(t);
  });
});
