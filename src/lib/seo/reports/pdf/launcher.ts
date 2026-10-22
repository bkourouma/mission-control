/**
 * Production du PDF d'un rapport : un Chromium sans tête transforme le HTML autonome du rapport en PDF A4.
 *
 * Garanties :
 * - `puppeteer-core` est importé à la demande (aucun coût tant qu'aucun PDF n'est produit) ;
 * - aucune requête réseau : toute requête dont l'adresse ne commence pas par `data:` (ou `about:blank`) est abandonnée,
 *   et JavaScript est désactivé dans la page (le HTML du rapport n'en contient pas) ;
 * - un seul navigateur à la fois pour ce lanceur (les appels sont mis en file) ;
 * - le navigateur est TOUJOURS fermé (`finally`), avec repli sur l'arrêt du processus si la fermeture échoue ou traîne ;
 * - délai total de 60 s, lancement compris ;
 * - les messages d'erreur sont en français, sans chemin, sans trace ni contenu du rapport.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveChromiumPath } from "@/lib/seo/audit/render-path";

/** Message quand Chromium est introuvable. */
export const PDF_CHROMIUM_MISSING_MESSAGE = "La production du PDF demande Chromium, introuvable sur ce serveur (variable AUDIT_CHROMIUM_PATH).";
/** Message générique pour toute autre erreur. */
export const PDF_FAILED_MESSAGE = "Le PDF n'a pas pu être produit.";
/** Message quand le délai est dépassé. */
export const PDF_TIMEOUT_MESSAGE = "Le PDF n'a pas pu être produit dans le délai imparti.";

export class ReportPdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportPdfError";
  }
}

// ───────────── Types minimaux du navigateur (permettent un faux navigateur dans les tests) ─────────────

export interface PdfRequestLike {
  url(): string;
  abort(errorCode?: string): Promise<void> | void;
  continue(): Promise<void> | void;
}

export interface PdfPageLike {
  setRequestInterception(enabled: boolean): Promise<void>;
  setJavaScriptEnabled(enabled: boolean): Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- la signature réelle de `on` est générique selon l'évènement
  on(event: string, handler: (arg: any) => unknown): unknown;
  setContent(html: string, options: { waitUntil: "load"; timeout?: number }): Promise<void>;
  pdf(options: { format: "A4"; printBackground: boolean; preferCSSPageSize: boolean }): Promise<Uint8Array>;
  close?(): Promise<void>;
}

export interface PdfBrowserLike {
  newPage(): Promise<PdfPageLike>;
  close(): Promise<void>;
  process?(): { kill(signal?: NodeJS.Signals | number): boolean } | null;
}

export interface PdfLaunchOptions {
  executablePath: string;
  headless: boolean;
  args: string[];
  userDataDir?: string;
}

export interface RenderPdfOptions {
  /** Chemin de Chromium ; absent : `resolveChromiumPath()`. */
  executablePath?: string;
  /** Délai total en millisecondes, lancement compris (60 000 par défaut). */
  timeoutMs?: number;
  /** Délai accordé à la fermeture avant l'arrêt forcé du processus (5 000 par défaut). */
  closeGraceMs?: number;
  /** Remplace le lancement de Chromium (tests). */
  launch?: (options: PdfLaunchOptions) => Promise<PdfBrowserLike>;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_CLOSE_GRACE_MS = 5_000;
const LAUNCH_ARGS = [
  "--no-sandbox",
  "--disable-dev-shm-usage",
  "--disable-gpu",
  "--disable-extensions",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
];

class DeadlineError extends Error {}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError("délai dépassé")), Math.max(1, ms));
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

async function defaultLaunch(options: PdfLaunchOptions): Promise<PdfBrowserLike> {
  const puppeteer = await import("puppeteer-core");
  return (await puppeteer.launch({
    executablePath: options.executablePath,
    headless: options.headless,
    args: options.args,
    userDataDir: options.userDataDir,
  })) as unknown as PdfBrowserLike;
}

/** Ferme le navigateur sans jamais lever ; arrête le processus si la fermeture échoue ou traîne. */
async function closeBrowser(browser: PdfBrowserLike, graceMs: number): Promise<void> {
  try {
    await withDeadline(browser.close(), graceMs);
  } catch {
    try {
      browser.process?.()?.kill("SIGKILL");
    } catch {
      // Rien de plus à faire : le processus est déjà parti ou inaccessible.
    }
  }
}

/** Vrai si l'adresse est autorisée : contenu intégré (`data:`) ou page vide. */
export function isAllowedPdfUrl(url: string): boolean {
  return url.startsWith("data:") || url === "about:blank";
}

async function produce(html: string, options: RenderPdfOptions): Promise<Buffer> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const graceMs = options.closeGraceMs ?? DEFAULT_CLOSE_GRACE_MS;
  const executablePath = options.executablePath ?? resolveChromiumPath();
  if (!executablePath) throw new ReportPdfError(PDF_CHROMIUM_MISSING_MESSAGE);

  const launch = options.launch ?? defaultLaunch;
  const startedAt = Date.now();
  const remaining = () => timeoutMs - (Date.now() - startedAt);
  let profileDir: string | undefined;
  // `launching` : lancement encore en cours quand le délai tombe ; le navigateur qui en sortira devra être fermé.
  const state: { browser: PdfBrowserLike | null; launching: Promise<PdfBrowserLike> | null } = { browser: null, launching: null };

  try {
    return await withDeadline(
      (async () => {
        profileDir = await mkdtemp(join(tmpdir(), "mc-pdf-"));
        state.launching = launch({ executablePath, headless: true, args: LAUNCH_ARGS, userDataDir: profileDir });
        const browser = await state.launching;
        state.browser = browser;
        const page = await browser.newPage();
        await page.setJavaScriptEnabled(false);
        await page.setRequestInterception(true);
        page.on("request", (request: PdfRequestLike) => {
          const action = isAllowedPdfUrl(request.url()) ? request.continue() : request.abort("blockedbyclient");
          Promise.resolve(action).catch(() => undefined);
        });
        await page.setContent(html, { waitUntil: "load", timeout: Math.max(1, remaining()) });
        const pdf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true });
        return Buffer.from(pdf);
      })(),
      timeoutMs,
    );
  } catch (error) {
    if (error instanceof ReportPdfError) throw error;
    if (error instanceof DeadlineError) throw new ReportPdfError(PDF_TIMEOUT_MESSAGE);
    // Détail côté serveur seulement, jamais le HTML du rapport ni dans la réponse.
    console.error("[rapport-pdf] échec de la production du PDF :", error instanceof Error ? error.message : "erreur inconnue");
    throw new ReportPdfError(PDF_FAILED_MESSAGE);
  } finally {
    if (!state.browser && state.launching) {
      // Le lancement a dépassé le délai : on attend sa fin pour fermer le navigateur qui en sort.
      state.launching.then((late) => closeBrowser(late, graceMs)).catch(() => undefined);
    }
    if (state.browser) await closeBrowser(state.browser, graceMs);
    if (profileDir) await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** File simple : un seul PDF en production à la fois, les appels suivants attendent leur tour. */
let queueTail: Promise<unknown> = Promise.resolve();

/** Produit le PDF A4 d'un HTML autonome. Lève `ReportPdfError` (message en français) en cas d'échec. */
export async function renderPdf(html: string, options: RenderPdfOptions = {}): Promise<Buffer> {
  const run = queueTail.then(
    () => produce(html, options),
    () => produce(html, options),
  );
  queueTail = run.catch(() => undefined);
  return run;
}
