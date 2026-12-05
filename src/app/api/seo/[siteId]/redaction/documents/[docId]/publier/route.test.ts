import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WordPressError } from "@/lib/seo/wordpress/types";

/** Réponse 409 « déjà publié » : l'adresse publique n'est ajoutée que si WordPress la donne et qu'elle est en http(s). */

const m = vi.hoisted(() => ({
  publishDocument: vi.fn(),
  loadClient: vi.fn(),
  findDoc: vi.fn(),
  getPost: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: { seoWritingDocument: { findFirst: m.findDoc } } }));
vi.mock("@/lib/seo/wordpress/service", () => ({
  getPublishState: vi.fn(),
  publishDocument: m.publishDocument,
  loadWordPressPublicationClient: m.loadClient,
}));

import { POST } from "./route";

const call = () =>
  POST(
    new NextRequest("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    }),
    { params: Promise.resolve({ siteId: "s", docId: "d" }) } as never,
  );

beforeEach(() => {
  vi.resetAllMocks();
  m.publishDocument.mockRejectedValue(new WordPressError("ALREADY_LIVE", "Déjà en ligne."));
  m.findDoc.mockResolvedValue({ wpPostId: 7 });
  m.loadClient.mockResolvedValue({ client: { getPublicationPost: m.getPost } });
});

describe("POST publier : article déjà publié", () => {
  it("renvoie 409 avec l'adresse publique quand WordPress la donne", async () => {
    m.getPost.mockResolvedValue({ link: "https://site.test/article" });
    const res = await call();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "ALREADY_LIVE", liveUrl: "https://site.test/article" });
  });

  it("adresse non http : 409 sans liveUrl", async () => {
    m.getPost.mockResolvedValue({ link: "javascript:alert(1)" });
    const res = await call();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("ALREADY_LIVE");
    expect(body).not.toHaveProperty("liveUrl");
  });

  it("lecture WordPress en échec : 409 sans liveUrl", async () => {
    m.getPost.mockRejectedValue(new Error("réseau"));
    const res = await call();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe("ALREADY_LIVE");
    expect(body).not.toHaveProperty("liveUrl");
  });
});
