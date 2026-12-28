import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DisavowList } from "./disavow-list";
import { disavowEntryUrl, type DisavowEntry } from "./disavow-logic";
import { deleteDisavowEntry, runOncePerEntry } from "./disavow-screen";

describe("retrait d'une entrée de désaveu", () => {
  it("deux déclenchements pendant la requête : un seul appel, puis un nouvel essai possible", async () => {
    const lock = new Set<string>();
    let fail: (e: Error) => void = () => {};
    const call = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    const first = runOncePerEntry(lock, "a", call);
    await runOncePerEntry(lock, "a", call);
    expect(call).toHaveBeenCalledTimes(1);
    fail(new Error("échec"));
    await expect(first).rejects.toThrow("échec");
    expect(lock.has("a")).toBe(false);
    await runOncePerEntry(lock, "a", async () => {});
  });

  it("appel de retrait : un seul DELETE à l'adresse de l'entrée, sans corps, même sur double déclenchement", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetch);
    try {
      const lock = new Set<string>();
      const remove = async () => void (await deleteDisavowEntry("s 1", "a/b"));
      await Promise.all([runOncePerEntry(lock, "a/b", remove), runOncePerEntry(lock, "a/b", remove)]);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe(disavowEntryUrl("s 1", "a/b"));
      expect(init?.method).toBe("DELETE");
      expect(init?.body).toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("le bouton « Retirer » de l'entrée en cours est en attente, pas les autres", () => {
    const entry = (id: string) => ({ id, type: "domain", value: `${id}.example`, note: null, createdAt: "2026-01-05T00:00:00.000Z" }) as unknown as DisavowEntry;
    const h = renderToStaticMarkup(
      createElement(DisavowList, { items: [entry("a"), entry("b")], pending: new Set(["a"]), onEditNote: () => {}, onRemove: () => {} }),
    );
    expect(h.match(/aria-busy="true"/g)).toHaveLength(1);
  });
});
