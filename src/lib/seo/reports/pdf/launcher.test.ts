import { describe, expect, it, vi } from "vitest";
import {
  PDF_CHROMIUM_MISSING_MESSAGE,
  PDF_FAILED_MESSAGE,
  ReportPdfError,
  isAllowedPdfUrl,
  renderPdf,
  type PdfBrowserLike,
  type PdfPageLike,
  type PdfRequestLike,
} from "./launcher";

type Handler = (request: PdfRequestLike) => unknown;

interface Fake {
  browser: PdfBrowserLike;
  closed: () => number;
  killed: () => number;
  request: (url: string) => { aborted: boolean; continued: boolean };
  js: () => boolean | null;
}

function fakeBrowser(opts: { pdf?: () => Promise<Uint8Array>; setContent?: () => Promise<void>; close?: () => Promise<void> } = {}): Fake {
  let closed = 0;
  let killed = 0;
  let handler: Handler | null = null;
  let js: boolean | null = null;
  const page: PdfPageLike = {
    setRequestInterception: async () => undefined,
    setJavaScriptEnabled: async (v) => {
      js = v;
    },
    on: (event, h) => {
      if (event === "request") handler = h;
    },
    setContent: opts.setContent ?? (async () => undefined),
    pdf: opts.pdf ?? (async () => new Uint8Array(Buffer.from("%PDF-1.4 faux"))),
  };
  const browser: PdfBrowserLike = {
    newPage: async () => page,
    close: async () => {
      closed += 1;
      if (opts.close) await opts.close();
    },
    process: () => ({
      kill: () => {
        killed += 1;
        return true;
      },
    }),
  };
  return {
    browser,
    closed: () => closed,
    killed: () => killed,
    js: () => js,
    request: (url) => {
      const state = { aborted: false, continued: false };
      handler?.({ url: () => url, abort: () => void (state.aborted = true), continue: () => void (state.continued = true) });
      return state;
    },
  };
}

describe("isAllowedPdfUrl", () => {
  it("n'accepte que data: et about:blank", () => {
    expect(isAllowedPdfUrl("data:image/png;base64,AAAA")).toBe(true);
    expect(isAllowedPdfUrl("about:blank")).toBe(true);
    for (const u of ["http://127.0.0.1/x", "https://exemple.com/a.png", "file:///etc/passwd", "ftp://x", "blob:abc", "//x.com/a"]) {
      expect(isAllowedPdfUrl(u)).toBe(false);
    }
  });
});

describe("renderPdf (faux navigateur)", () => {
  it("produit un PDF, bloque les requêtes non-data, désactive JavaScript et ferme le navigateur", async () => {
    const fake = fakeBrowser();
    const launch = vi.fn(async () => fake.browser);
    const out = await renderPdf("<html></html>", { executablePath: "/faux/chrome", launch });
    expect(out.subarray(0, 5).toString()).toBe("%PDF-");
    expect(launch).toHaveBeenCalledOnce();
    const args = (launch.mock.calls[0] as unknown as [{ args: string[]; headless: boolean }])[0];
    expect(args.headless).toBe(true);
    expect(args.args).toEqual(expect.arrayContaining(["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"]));
    expect(fake.js()).toBe(false);
    expect(fake.request("http://127.0.0.1:1/x.png")).toEqual({ aborted: true, continued: false });
    expect(fake.request("data:image/png;base64,AAAA")).toEqual({ aborted: false, continued: true });
    expect(fake.request("about:blank")).toEqual({ aborted: false, continued: true });
    expect(fake.closed()).toBe(1);
  });

  it("ferme le navigateur et traduit l'erreur sans fuite", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fake = fakeBrowser({ pdf: async () => Promise.reject(new Error("C:\\secret\\chemin SECRET-HTML")) });
    const error = await renderPdf("<p>SECRET-HTML</p>", { executablePath: "x", launch: async () => fake.browser }).catch((e) => e);
    expect(error).toBeInstanceOf(ReportPdfError);
    expect(error.message).toBe(PDF_FAILED_MESSAGE);
    expect(fake.closed()).toBe(1);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("<p>");
    spy.mockRestore();
  });

  it("ferme le navigateur en cas de délai dépassé", async () => {
    const fake = fakeBrowser({ setContent: () => new Promise(() => undefined) });
    const error = await renderPdf("<p/>", { executablePath: "x", timeoutMs: 80, launch: async () => fake.browser }).catch((e) => e);
    expect(error).toBeInstanceOf(ReportPdfError);
    expect(error.message).toContain("délai");
    expect(fake.closed()).toBe(1);
  });

  it("ferme le navigateur lancé trop tard après le délai", async () => {
    const fake = fakeBrowser();
    const error = await renderPdf("<p/>", {
      executablePath: "x",
      timeoutMs: 50,
      launch: () => new Promise((resolve) => setTimeout(() => resolve(fake.browser), 150)),
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ReportPdfError);
    await vi.waitFor(() => expect(fake.closed()).toBe(1));
  });

  it("arrête le processus si la fermeture échoue ou traîne", async () => {
    const failing = fakeBrowser({ close: () => Promise.reject(new Error("boom")) });
    await renderPdf("<p/>", { executablePath: "x", launch: async () => failing.browser });
    expect(failing.killed()).toBe(1);
    const slow = fakeBrowser({ close: () => new Promise(() => undefined) });
    await renderPdf("<p/>", { executablePath: "x", closeGraceMs: 50, launch: async () => slow.browser });
    expect(slow.killed()).toBe(1);
  });

  it("sérialise les appels : jamais deux navigateurs ouverts en même temps", async () => {
    let open = 0;
    let maxOpen = 0;
    const launch = async () => {
      const fake = fakeBrowser({
        pdf: async () => {
          await new Promise((r) => setTimeout(r, 30));
          return new Uint8Array(Buffer.from("%PDF-"));
        },
      });
      open += 1;
      maxOpen = Math.max(maxOpen, open);
      const close = fake.browser.close;
      fake.browser.close = async () => {
        open -= 1;
        await close();
      };
      return fake.browser;
    };
    await Promise.all([1, 2, 3, 4].map(() => renderPdf("<p/>", { executablePath: "x", launch })));
    expect(maxOpen).toBe(1);
    expect(open).toBe(0);
  });

  it("une erreur n'empêche pas l'appel suivant", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bad = fakeBrowser({ pdf: () => Promise.reject(new Error("x")) });
    const good = fakeBrowser();
    const first = renderPdf("<p/>", { executablePath: "x", launch: async () => bad.browser }).catch((e) => e);
    const second = renderPdf("<p/>", { executablePath: "x", launch: async () => good.browser });
    expect(await first).toBeInstanceOf(ReportPdfError);
    expect((await second).subarray(0, 5).toString()).toBe("%PDF-");
    vi.restoreAllMocks();
  });

  it("Chromium introuvable : message dédié, sans lancer", async () => {
    const saved = process.env.AUDIT_CHROMIUM_PATH;
    process.env.AUDIT_CHROMIUM_PATH = "/introuvable/chromium-absent";
    try {
      const launch = vi.fn();
      const error = await renderPdf("<p/>", { launch }).catch((e) => e);
      expect(error).toBeInstanceOf(ReportPdfError);
      expect(error.message).toBe(PDF_CHROMIUM_MISSING_MESSAGE);
      expect(launch).not.toHaveBeenCalled();
    } finally {
      if (saved === undefined) delete process.env.AUDIT_CHROMIUM_PATH;
      else process.env.AUDIT_CHROMIUM_PATH = saved;
    }
  });
});
