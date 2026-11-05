import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderPdf } from "./launcher";

// Test avec un vrai Chromium (ou Chrome/Edge) : ignoré si aucun exécutable fonctionnel n'est trouvé. Serveur local 127.0.0.1 uniquement.

const CANDIDATES = [
  process.env.AUDIT_CHROMIUM_PATH,
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

function isUsable(p: string | undefined): p is string {
  if (!p || !existsSync(p)) return false;
  try {
    const res = spawnSync(p, ["--headless", "--no-sandbox", "--disable-gpu", "--dump-dom", "about:blank"], {
      timeout: 5000,
      stdio: "ignore",
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

const executablePath = CANDIDATES.find(isUsable) ?? null;

describe.skipIf(!executablePath)("renderPdf (vrai Chromium)", () => {
  let server: http.Server;
  let port = 0;
  let hits = 0;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      hits += 1;
      res.setHeader("content-type", "image/png");
      res.end("x");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("produit un PDF A4 sans jamais joindre le réseau", async () => {
    const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>@page{size:A4;margin:15mm}body{font-family:sans-serif}</style></head>
<body><h1>Rapport de septembre — éàçüœ</h1><p>Texte accentué : référencement naturel, événement.</p>
<img src="http://127.0.0.1:${port}/logo.png" alt="distant"><svg width="120" height="60" role="img"><title>courbe</title><path d="M0 50 L40 20 L80 35 L120 5" stroke="#1d4ed8" fill="none" stroke-width="3"/></svg>
<link rel="stylesheet" href="http://127.0.0.1:${port}/style.css"></body></html>`;
    const pdf = await renderPdf(html, { executablePath: executablePath!, timeoutMs: 45_000 });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(1024);
    // A4 = 595 x 842 pt (Chromium écrit 594,96 quand la taille vient de @page en millimètres).
    const box = /MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString("latin1"));
    expect(box).not.toBeNull();
    expect(Math.round(Number(box![1]))).toBe(595);
    expect(Math.round(Number(box![2]))).toBe(842);
    expect(hits).toBe(0);
  }, 60_000);
});
