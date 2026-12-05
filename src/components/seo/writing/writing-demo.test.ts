import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import {
  PAGE_SUGGESTION_KINDS,
  contentBriefSchema,
  countWordsInHtml,
  emptyBrief,
  htmlToText,
  type SelectionCommandRequest,
} from "@/lib/seo/writing/types";
import {
  DEMO_BRIEF,
  DEMO_DOCUMENTS,
  DEMO_DOCUMENT_IDS,
  DEMO_MAX_VERSIONS,
  DEMO_PROFILE,
  DEMO_SCORES,
  DEMO_VERSIONS,
  buildDemoCommandText,
  createDemoWritingApi,
} from "./writing-demo";

const make = () => createDemoWritingApi({ latencyMs: 0 });

async function collect(iterable: AsyncIterable<string>) {
  const out: string[] = [];
  for await (const part of iterable) out.push(part);
  return out;
}

const COMMAND: SelectionCommandRequest = { command: "rephrase", selection: "Un audit SEO permet de repérer les freins." };

describe("jeux de données", () => {
  it("le brief est complet et sa forme respecte le schéma", () => {
    expect(DEMO_BRIEF.topics.length).toBeGreaterThanOrEqual(5);
    expect(DEMO_BRIEF.topics.length).toBeLessThanOrEqual(6);
    expect(DEMO_BRIEF.terms.length).toBeGreaterThanOrEqual(12);
    expect(DEMO_BRIEF.questions.length).toBeGreaterThan(0);
    expect(DEMO_BRIEF.outline.some((o) => o.level === 3)).toBe(true);
    expect(DEMO_BRIEF.sources).toHaveLength(6);
    for (const s of DEMO_BRIEF.sources) expect(new URL(s.url).hostname.endsWith(".example")).toBe(true);
    for (const t of DEMO_BRIEF.topics) expect(t.terms.length).toBeGreaterThan(0);
    expect(contentBriefSchema.parse(DEMO_BRIEF)).toEqual(DEMO_BRIEF);
  });

  it("propose quatre documents aux profils variés", () => {
    expect(DEMO_DOCUMENTS.map((d) => d.id)).toEqual(Object.values(DEMO_DOCUMENT_IDS));
    expect(DEMO_DOCUMENTS.every((d) => d.id.startsWith("demo-doc-"))).toBe(true);
    const [article, draft, page, review] = DEMO_DOCUMENTS;
    const words = countWordsInHtml(article.content);
    expect(words).toBeGreaterThan(330);
    expect(words).toBeLessThan(480);
    expect(draft.content).toBe("");
    expect(draft.brief).toEqual(emptyBrief(draft.keyword));
    expect(page.type).toBe("OPTIMIZED_PAGE");
    expect(page.sourceUrl).toMatch(/^https:\/\//);
    expect(review.status).toBe("IN_REVIEW");
  });

  it("les notes figées sont cohérentes avec le brief et le texte", () => {
    const ids = DEMO_BRIEF.topics.map((t) => t.id);
    expect(DEMO_SCORES.content.perTopic.map((t) => t.topicId)).toEqual(ids);
    for (const t of DEMO_SCORES.content.perTopic) {
      const topic = DEMO_BRIEF.topics.find((b) => b.id === t.topicId);
      expect([...t.termsFound, ...t.termsMissing].sort()).toEqual([...(topic?.terms ?? [])].sort());
    }
    expect(DEMO_SCORES.seo.checks).toHaveLength(10);
    const text = htmlToText(DEMO_DOCUMENTS[0].content);
    for (const s of DEMO_SCORES.topics.sentences) expect(text.slice(s.start, s.end)).toBe(s.text);
  });

  it("les versions de démonstration renvoient au premier et au dernier document relu", () => {
    expect(DEMO_VERSIONS.filter((v) => v.documentId === DEMO_DOCUMENT_IDS.article).length).toBeGreaterThanOrEqual(3);
    expect(DEMO_VERSIONS.at(3)?.content).toBe(DEMO_DOCUMENTS[0].content);
  });
});

describe("fiche et documents", () => {
  it("lit et enregistre la fiche sans modifier les données d'origine", async () => {
    const api = make();
    expect(api.demo).toBe(true);
    const profile = await api.getProfile();
    expect(profile).toEqual(DEMO_PROFILE);
    profile.activity = "modifié";
    expect(await api.saveProfile({ ...DEMO_PROFILE, tone: 2 })).toMatchObject({ tone: 2 });
    expect((await api.getProfile()).tone).toBe(2);
    expect((await make().getProfile()).tone).toBe(DEMO_PROFILE.tone);
  });

  it("liste les documents avec nombre de mots et dernière version", async () => {
    const list = await make().listDocuments();
    expect(list).toHaveLength(4);
    const article = list.find((d) => d.id === DEMO_DOCUMENT_IDS.article);
    expect(article?.wordCount).toBe(countWordsInHtml(DEMO_DOCUMENTS[0].content));
    expect(article?.lastVersion?.kind).toBe("MANUAL_SAVE");
    expect(list.find((d) => d.id === DEMO_DOCUMENT_IDS.draft)?.lastVersion).toBeNull();
    expect(list.find((d) => d.id === DEMO_DOCUMENT_IDS.draft)?.wordCount).toBe(0);
  });

  it("crée, lit, modifie et supprime un document", async () => {
    const api = make();
    const created = await api.createDocument({ keyword: "  netlinking  " });
    expect(created).toMatchObject({ keyword: "netlinking", type: "ARTICLE", status: "DRAFT", content: "", siteId: "demo-site" });
    expect(created.id).toBe("demo-doc-5");
    const updated = await api.updateDocument(created.id, { title: "Mon titre", content: "<p>Un deux trois</p>", status: "IN_REVIEW" });
    expect(updated).toMatchObject({ title: "Mon titre", status: "IN_REVIEW" });
    expect((await api.getDocument(created.id)).content).toBe("<p>Un deux trois</p>");
    expect((await api.listDocuments()).find((d) => d.id === created.id)?.wordCount).toBe(3);
    await api.deleteDocument(created.id);
    await expect(api.getDocument(created.id)).rejects.toMatchObject({ status: 404, message: "Document introuvable." });
  });

  it("renvoie des copies : modifier le résultat ne change pas l'état", async () => {
    const api = make();
    const doc = await api.getDocument(DEMO_DOCUMENT_IDS.article);
    doc.title = "Autre";
    expect((await api.getDocument(DEMO_DOCUMENT_IDS.article)).title).toBe(DEMO_DOCUMENTS[0].title);
  });

  it("répond 404 pour un document inconnu, partout", async () => {
    const api = make();
    const calls: Array<() => Promise<unknown>> = [
      () => api.getDocument("x"),
      () => api.updateDocument("x", { title: "a" }),
      () => api.deleteDocument("x"),
      () => api.listVersions("x"),
      () => api.saveVersion("x", { kind: "MANUAL_SAVE", content: "" }),
      () => api.getVersion("x", "y"),
      () => api.restoreVersion("x", "y"),
      () => api.buildBrief("x"),
      () => api.quoteBrief("x"),
      () => api.quoteArticle("x"),
      () => collect(api.generateArticle("x")),
      () => collect(api.runSelectionCommand("x", COMMAND)),
      () => api.proposeTitles("x", { keyword: "a" }),
      () => api.exportDocument("x", "html"),
    ];
    for (const call of calls) {
      await expect(call()).rejects.toMatchObject({ status: 404, message: "Document introuvable." });
    }
  });
});

describe("versions", () => {
  it("liste les versions, la plus récente d'abord", async () => {
    const versions = await make().listVersions(DEMO_DOCUMENT_IDS.article);
    expect(versions).toHaveLength(4);
    expect(versions[0].kind).toBe("MANUAL_SAVE");
    expect(versions.map((v) => v.createdAt)).toEqual([...versions.map((v) => v.createdAt)].sort().reverse());
    expect(versions[3].wordCount).toBeLessThan(versions[0].wordCount);
  });

  it("enregistre, lit puis restaure une version", async () => {
    const api = make();
    const saved = await api.saveVersion(DEMO_DOCUMENT_IDS.draft, { kind: "MANUAL_SAVE", label: " Essai ", content: "<p>Texte</p>" });
    expect(saved).toMatchObject({ label: "Essai", content: "<p>Texte</p>", documentId: DEMO_DOCUMENT_IDS.draft });
    expect(await api.getVersion(DEMO_DOCUMENT_IDS.draft, saved.id)).toEqual(saved);
    const restored = await api.restoreVersion(DEMO_DOCUMENT_IDS.draft, saved.id);
    expect(restored.content).toBe("<p>Texte</p>");
    expect((await api.getDocument(DEMO_DOCUMENT_IDS.draft)).content).toBe("<p>Texte</p>");
    await expect(api.getVersion(DEMO_DOCUMENT_IDS.draft, "demo-ver-1")).rejects.toMatchObject({ status: 404 });
  });

  it(`conserve ${DEMO_MAX_VERSIONS} versions au plus et garde toujours la première`, async () => {
    const api = make();
    const id = DEMO_DOCUMENT_IDS.draft;
    const first = await api.saveVersion(id, { kind: "MANUAL_SAVE", label: "première", content: "a" });
    for (let i = 0; i < 60; i++) await api.saveVersion(id, { kind: "MANUAL_SAVE", label: `v${i}`, content: `c${i}` });
    const list = await api.listVersions(id);
    expect(list).toHaveLength(DEMO_MAX_VERSIONS);
    expect(list.at(-1)?.id).toBe(first.id); // la plus ancienne (la première) est toujours là
    expect(list[0].label).toBe("v59");
  });

  it("supprimer un document supprime ses versions", async () => {
    const api = make();
    await api.deleteDocument(DEMO_DOCUMENT_IDS.article);
    await expect(api.listVersions(DEMO_DOCUMENT_IDS.article)).rejects.toMatchObject({ status: 404 });
  });
});

describe("brief", () => {
  it("renvoie le brief de démonstration, adapté au mot-clé, et l'enregistre", async () => {
    const api = make();
    const same = await api.buildBrief(DEMO_DOCUMENT_IDS.article);
    expect(same).toEqual(DEMO_BRIEF);
    const adapted = await api.buildBrief(DEMO_DOCUMENT_IDS.draft, { keyword: "maillage interne" });
    expect(adapted.keyword).toBe("maillage interne");
    expect(adapted.terms[0].term).toBe("maillage interne");
    expect(adapted.sources).toEqual(DEMO_BRIEF.sources);
    expect(JSON.stringify({ ...adapted, sources: [] })).not.toMatch(/audit seo/i);
    expect((await api.getDocument(DEMO_DOCUMENT_IDS.draft)).brief).toEqual(adapted);
  });

  it("devis de démonstration : sans réseau ni coût, au contrat de WritingApi", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    try {
      const api = make();
      const brief = await api.quoteBrief(DEMO_DOCUMENT_IDS.article);
      expect(brief).toMatchObject({ totalUsd: 0, block: null, serp: { usd: 0 }, ai: { usd: 0 } });
      expect(await api.quoteArticle(DEMO_DOCUMENT_IDS.article)).toEqual({ maxCostUsd: 0, firstAttemptMaxCostUsd: 0, remainingUsd: null, blocked: null });
      // Un montant confirmé est accepté et ignoré : la démonstration ne facture rien.
      expect((await collect(api.generateArticle(DEMO_DOCUMENT_IDS.article, undefined, { maxCostUsd: 0 }))).length).toBeGreaterThan(0);
      await api.buildBrief(DEMO_DOCUMENT_IDS.article, { maxCostUsd: 0 });
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("une annulation avant la fin rejette avec une erreur d'annulation", async () => {
    const api = createDemoWritingApi({ latencyMs: 50 });
    const controller = new AbortController();
    const promise = api.buildBrief(DEMO_DOCUMENT_IDS.article, undefined, controller.signal);
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("flux de texte", () => {
  it("génère l'article par morceaux, en HTML bâti sur le plan du brief", async () => {
    const parts = await collect(make().generateArticle(DEMO_DOCUMENT_IDS.article));
    expect(parts.length).toBeGreaterThan(10);
    const html = parts.join("");
    expect(html).toContain("<h2>Pourquoi réaliser un audit SEO ?</h2>");
    expect(html).toContain("<h3>L'analyse technique</h3>");
    expect(countWordsInHtml(html)).toBeGreaterThan(100);
  });

  it("est déterministe", async () => {
    const a = (await collect(make().generateArticle(DEMO_DOCUMENT_IDS.article))).join("");
    const b = (await collect(make().generateArticle(DEMO_DOCUMENT_IDS.article))).join("");
    expect(a).toBe(b);
  });

  it("génère un article même sans plan dans le brief", async () => {
    const html = (await collect(make().generateArticle(DEMO_DOCUMENT_IDS.draft))).join("");
    expect(html).toContain("stratégie de contenu");
    expect(html).toContain("<h2>");
  });

  it("répond aux cinq commandes sur la sélection", async () => {
    const api = make();
    for (const command of ["rephrase", "expand", "summarize", "continue", "ask"] as const) {
      const text = (
        await collect(api.runSelectionCommand(DEMO_DOCUMENT_IDS.article, { command, selection: COMMAND.selection, question: "Pourquoi ?" }))
      ).join("");
      expect(text).toBe(buildDemoCommandText(command, COMMAND.selection, "Pourquoi ?"));
      expect(text.length).toBeGreaterThan(20);
    }
    expect(buildDemoCommandText("ask", "x", "Pourquoi ?")).toContain("« Pourquoi ? »");
    expect(buildDemoCommandText("summarize", "mot ".repeat(100))).toMatch(/…$/);
  });

  it("s'arrête sans erreur quand le signal est annulé en cours de flux", async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    for await (const part of createDemoWritingApi({ latencyMs: 0 }).generateArticle(DEMO_DOCUMENT_IDS.article, controller.signal)) {
      seen.push(part);
      if (seen.length === 3) controller.abort();
    }
    expect(seen).toHaveLength(3);
  });

  it("s'arrête sans erreur quand le signal est annulé pendant une attente", async () => {
    const api = createDemoWritingApi({ latencyMs: 200 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 10);
    expect(await collect(api.runSelectionCommand(DEMO_DOCUMENT_IDS.article, COMMAND, controller.signal))).toEqual([]);
  });

  it("ne produit rien quand le signal est déjà annulé", async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await collect(make().generateArticle(DEMO_DOCUMENT_IDS.article, controller.signal))).toEqual([]);
  });
});

describe("titres et optimisation", () => {
  it("propose 3 titres et 3 descriptions avec des statuts variés", async () => {
    const result = await make().proposeTitles(DEMO_DOCUMENT_IDS.article, { keyword: "audit seo" });
    expect(result.titles).toHaveLength(3);
    expect(result.descriptions).toHaveLength(3);
    expect(result.titles.map((t) => t.status)).toEqual(["ok", "ok", "long"]);
    expect(result.descriptions.map((d) => d.status)).toEqual(["ok", "ok", "short"]);
    for (const p of [...result.titles, ...result.descriptions]) expect(p.length).toBe(p.text.length);
  });

  it("optimise une page : nouveau document et suggestions variées", async () => {
    const api = make();
    const result = await api.optimizePage({ url: "https://www.atelier-numerique.example/services", keyword: "agence seo" });
    expect(result.document).toMatchObject({
      type: "OPTIMIZED_PAGE",
      sourceUrl: "https://www.atelier-numerique.example/services",
      keyword: "agence seo",
    });
    expect(result.suggestions.length).toBeGreaterThanOrEqual(5);
    expect(result.suggestions.length).toBeLessThanOrEqual(8);
    expect(new Set(result.suggestions.map((s) => s.kind)).size).toBeGreaterThanOrEqual(4);
    for (const s of result.suggestions) expect(PAGE_SUGGESTION_KINDS).toContain(s.kind);
    expect(result.suggestions.map((s) => s.id)).toEqual(result.suggestions.map((_, i) => `s${i + 1}`));
    expect((await api.listDocuments()).some((d) => d.id === result.document.id)).toBe(true);
    const defaulted = await api.optimizePage({ url: "https://www.atelier-numerique.example/" });
    expect(defaulted.document.keyword).toBe("référencement naturel");
  });
});

describe("export", () => {
  it("exporte un document HTML minimal et échappé", async () => {
    const api = make();
    const doc = await api.updateDocument(DEMO_DOCUMENT_IDS.draft, {
      title: 'Titre <b>"risqué"</b> & Cie',
      content: "<p>Bonjour</p><script>alert(1)</script>",
    });
    const file = await api.exportDocument(doc.id, "html");
    const html = await file.blob.text();
    expect(file.fileName).toMatch(/\.html$/);
    expect(file.blob.type).toContain("text/html");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("<title>Titre &lt;b&gt;&quot;risqué&quot;&lt;/b&gt; &amp; Cie</title>");
    expect(html).toContain("<p>Bonjour</p>");
    expect(html).not.toContain("<script");
  });

  it("nomme le fichier d'après le titre", async () => {
    const file = await make().exportDocument(DEMO_DOCUMENT_IDS.article, "html");
    expect(file.fileName).toBe("audit-seo-methode-complete-en-7-etapes.html");
  });

  it("refuse l'export Word avec une erreur 501", async () => {
    const error = await make().exportDocument(DEMO_DOCUMENT_IDS.article, "docx").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 501, message: "L'export Word n'est pas disponible avec les données de démonstration." });
  });
});

describe("erreurs de service de démonstration", () => {
  it("« plafond » donne une erreur 402 à la génération et aux autres appels IA", async () => {
    const api = make();
    const doc = await api.createDocument({ keyword: "plafond" });
    await expect(collect(api.generateArticle(doc.id))).rejects.toMatchObject({ status: 402 });
    await expect(collect(api.runSelectionCommand(doc.id, COMMAND))).rejects.toMatchObject({ status: 402 });
    await expect(api.buildBrief(doc.id)).rejects.toMatchObject({ status: 402 });
    await expect(api.proposeTitles(doc.id, { keyword: "plafond" })).rejects.toMatchObject({ status: 402 });
    await expect(api.optimizePage({ url: "https://exemple.example/", keyword: "plafond" })).rejects.toMatchObject({ status: 402 });
  });

  it("« sans-ia » donne une erreur 503", async () => {
    const api = make();
    const doc = await api.createDocument({ keyword: "Sans-IA" });
    const error = await collect(api.generateArticle(doc.id)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 503 });
  });
});

describe("liens internes et publication (démonstration)", () => {
  it("propose des liens à ajouter dans l'article, avec une ancre présente dans le passage", async () => {
    const result = await make().getInternalLinks(DEMO_DOCUMENT_IDS.article, {});
    expect(result.status).toBe("ok");
    expect(result.pageCount).toBeGreaterThan(0);
    expect(result.outgoing.length).toBeGreaterThan(0);
    for (const s of result.outgoing) expect(s.passage.slice(s.anchorOffset, s.anchorOffset + s.anchor.length)).toBe(s.anchor);
    expect(result.knownUrls.length).toBeGreaterThan(0);
  });
  it("utilise le texte envoyé plutôt que le texte enregistré", async () => {
    const api = make();
    const empty = await api.getInternalLinks(DEMO_DOCUMENT_IDS.article, { html: "<p>Rien à voir.</p>" });
    expect(empty.outgoing).toEqual([]);
  });
  it("variante « pas encore d'audit »", async () => {
    const result = await createDemoWritingApi({ latencyMs: 0, noAudit: true }).getInternalLinks(DEMO_DOCUMENT_IDS.article, {});
    expect(result).toMatchObject({ status: "no_audit", auditFinishedAt: null, pageCount: 0, outgoing: [], incoming: [], knownUrls: [] });
  });
  it("document inconnu : 404", async () => {
    await expect(make().getInternalLinks("inconnu", {})).rejects.toMatchObject({ status: 404 });
  });
  it("enregistre les champs de publication, une chaîne vide les efface", async () => {
    const api = make();
    const updated = await api.updateDocument(DEMO_DOCUMENT_IDS.article, { seoTitle: "Titre SEO", slug: "audit-seo", sources: [{ titre: "OMS", url: "https://www.who.int" }] });
    expect(updated).toMatchObject({ seoTitle: "Titre SEO", slug: "audit-seo", sources: [{ titre: "OMS", url: "https://www.who.int" }] });
    const cleared = await api.updateDocument(DEMO_DOCUMENT_IDS.article, { seoTitle: "" });
    expect(cleared.seoTitle).toBeNull();
    expect((await api.getDocument(DEMO_DOCUMENT_IDS.article)).slug).toBe("audit-seo");
  });
});
