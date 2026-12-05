import { afterEach, describe, expect, it } from "vitest";
import { createWordPressClient } from "./client";
import { startFakeWordPress, type FakeWordPress } from "./fake-wordpress-server";
import { createWordPressTransport } from "./transport";
import { WordPressError, type WpPostPayload } from "./types";

/** Client + transport réels contre le faux serveur WordPress local (127.0.0.1). */

let server: FakeWordPress | null = null;
afterEach(async () => {
  await server?.close();
  server = null;
});

const PASSWORD = "abcd efgh ijkl mnop";
const payload: WpPostPayload = { title: "Titre", contentHtml: "<p>Bonjour</p>", excerpt: "Extrait", categoryIds: [], tagIds: [] };

async function setup(opts: Parameters<typeof startFakeWordPress>[0] = {}, password = PASSWORD) {
  server = await startFakeWordPress({ categories: [{ id: 3, name: "Conseils", slug: "conseils" }], ...opts });
  return createWordPressClient({ baseUrl: server.baseUrl, username: "editeur", appPassword: password, transport: createWordPressTransport({ allowLocal: true }) });
}

describe("client WordPress contre le faux serveur", () => {
  it("teste la connexion, liste les catégories, crée puis met à jour le même brouillon", async () => {
    const client = await setup();
    expect((await client.testConnection()).canEditPosts).toBe(true);
    expect((await client.listCategories()).map((c) => c.name)).toEqual(["Conseils"]);
    const [tag] = await client.findOrCreateTags(["Nouveauté"]);
    const created = await client.createDraft({ ...payload, categoryIds: [3], tagIds: [tag.id] });
    expect(created.status).toBe("draft");
    expect(created.editUrl).toContain(`/wp-admin/post.php?post=${created.id}&action=edit`);
    const updated = await client.updateDraft(created.id, { ...payload, title: "Titre 2" });
    expect(updated.id).toBe(created.id);
    expect(Object.keys(server!.state.posts)).toHaveLength(1);
    const writes = server!.requests.filter((r) => r.method === "POST" && r.path.includes(`posts/${created.id}`));
    expect(writes[0].body).not.toHaveProperty("status");
  });

  it("refuse la mise à jour d'un article publié, sans écriture", async () => {
    const client = await setup();
    const created = await client.createDraft(payload);
    server!.state.posts[created.id].status = "publish";
    const before = server!.requests.length;
    await expect(client.updateDraft(created.id, payload)).rejects.toMatchObject({ code: "ALREADY_LIVE" });
    expect(server!.requests.slice(before).every((r) => r.method === "GET")).toBe(true);
  });

  it("signale les identifiants refusés sans jamais citer le mot de passe", async () => {
    const client = await setup({}, "mauvais mot de passe");
    const err = await client.testConnection().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WordPressError);
    expect((err as WordPressError).code).toBe("UNAUTHORIZED");
    expect((err as WordPressError).message).not.toContain("mauvais");
  });

  it("repli rest_route sans jolis permaliens, redirection non suivie, REST désactivé", async () => {
    const a = await setup({ prettyPermalinks: false });
    await expect(a.testConnection()).resolves.toMatchObject({ ok: true });
    await server!.close();
    const b = await setup({ restDisabled: true });
    await expect(b.testConnection()).rejects.toMatchObject({ code: "REST_DISABLED" });
    await server!.close();
    const c = await setup({ redirectTo: "https://autre.exemple.com/" });
    await expect(c.testConnection()).rejects.toMatchObject({ code: "REDIRECT" });
  });

  it("sans jolis permaliens, un client neuf (sans test préalable) envoie quand même l'article", async () => {
    const client = await setup({ prettyPermalinks: false });
    const created = await client.createDraft(payload);
    expect(created.status).toBe("draft");
    const [tag] = await client.findOrCreateTags(["Autre"]);
    expect(tag.name).toBe("Autre");
    expect(Object.keys(server!.state.posts)).toHaveLength(1);
  });

  it("assertEditable : accepte un brouillon, refuse un article publié ou supprimé", async () => {
    const client = await setup();
    const created = await client.createDraft(payload);
    await expect(client.assertEditable(created.id)).resolves.toBeUndefined();
    server!.state.posts[created.id].status = "publish";
    await expect(client.assertEditable(created.id)).rejects.toMatchObject({ code: "ALREADY_LIVE" });
    delete server!.state.posts[created.id];
    await expect(client.assertEditable(created.id)).rejects.toMatchObject({ code: "POST_GONE" });
  });
});


describe("slug et extensions SEO contre le faux serveur", () => {
  it("transmet le slug à la création et à la mise à jour, sans jamais envoyer de statut à la mise à jour", async () => {
    const client = await setup();
    const created = await client.createDraft({ ...payload, slug: "mon-article" });
    expect(server!.state.posts[created.id].slug).toBe("mon-article");
    const createReq = server!.requests.find((r) => r.method === "POST" && r.path.endsWith("/posts"));
    expect(createReq?.body).toMatchObject({ status: "draft", slug: "mon-article" });
    await client.updateDraft(created.id, { ...payload, slug: "autre-slug" });
    expect(server!.state.posts[created.id].slug).toBe("autre-slug");
    const sans = await client.createDraft(payload);
    expect(server!.requests.filter((r) => r.method === "POST").pop()?.body).not.toHaveProperty("slug");
    expect(server!.state.posts[sans.id].slug).toBe("");
  });

  it("détecte Yoast, Rank Math ou aucune extension d'après les espaces de noms", async () => {
    expect(await (await setup({ namespaces: ["wp/v2", "yoast/v1"] })).detectSeoPlugin()).toBe("yoast");
    await server!.close();
    expect(await (await setup({ namespaces: ["wp/v2", "rankmath/v1"] })).detectSeoPlugin()).toBe("rank_math");
    await server!.close();
    expect(await (await setup()).detectSeoPlugin()).toBeNull();
    await server!.close();
    // Sans jolis permaliens : même mécanisme rest_route que les autres requêtes.
    expect(await (await setup({ namespaces: ["wp/v2", "yoast/v1"], prettyPermalinks: false })).detectSeoPlugin()).toBe("yoast");
  });

  it("Yoast : valeurs acceptées seulement si la réponse les renvoie identiques ; le statut reste brouillon", async () => {
    const client = await setup({ namespaces: ["wp/v2", "yoast/v1"], registeredMetaKeys: ["_yoast_wpseo_title", "_yoast_wpseo_metadesc"] });
    const created = await client.createDraft(payload);
    await expect(client.writeSeoFields(created.id, "yoast", { title: "Titre SEO", description: "Méta description" })).resolves.toBe(true);
    expect(server!.state.posts[created.id].meta).toEqual({ _yoast_wpseo_title: "Titre SEO", _yoast_wpseo_metadesc: "Méta description" });
    expect(server!.state.posts[created.id].status).toBe("draft");
    const write = server!.requests.filter((r) => r.method === "POST").pop();
    expect(write?.body).toEqual({ meta: { _yoast_wpseo_title: "Titre SEO", _yoast_wpseo_metadesc: "Méta description" } });
  });

  it("Rank Math : clés ignorées par l'API puis route updateMeta absente = refusé, sans erreur", async () => {
    const client = await setup({ namespaces: ["wp/v2", "rankmath/v1"] });
    const created = await client.createDraft(payload);
    await expect(client.writeSeoFields(created.id, "rank_math", { title: "T", description: "D" })).resolves.toBe(false);
    expect(server!.state.posts[created.id].meta).toEqual({});
    expect(server!.requests.some((r) => r.path.includes("rankmath/v1/updateMeta") || r.path.includes("rankmath%2Fv1"))).toBe(true);
  });

  it("Rank Math : accepté par POST posts si les clés sont exposées, ou par updateMeta si la relecture les montre", async () => {
    const a = await setup({ namespaces: ["wp/v2", "rankmath/v1"], registeredMetaKeys: ["rank_math_title", "rank_math_description"] });
    const ca = await a.createDraft(payload);
    await expect(a.writeSeoFields(ca.id, "rank_math", { title: "T", description: "D" })).resolves.toBe(true);
    expect(server!.requests.some((r) => r.path.includes("updateMeta"))).toBe(false);
    await server!.close();
    const b = await setup({ namespaces: ["wp/v2", "rankmath/v1"], rankMathUpdateMeta: true });
    const cb = await b.createDraft(payload);
    await expect(b.writeSeoFields(cb.id, "rank_math", { title: "T", description: "D" })).resolves.toBe(true);
    const call = server!.requests.find((r) => r.path.includes("updateMeta"));
    expect(call?.body).toEqual({ objectType: "post", objectID: cb.id, meta: { rank_math_title: "T", rank_math_description: "D" } });
  });

  it("writeSeoFields : article publié entre-temps = erreur ALREADY_LIVE, aucune écriture", async () => {
    const client = await setup({ namespaces: ["wp/v2", "yoast/v1"], registeredMetaKeys: ["_yoast_wpseo_title", "_yoast_wpseo_metadesc"] });
    const created = await client.createDraft(payload);
    server!.state.posts[created.id].status = "publish";
    const before = server!.requests.filter((r) => r.method === "POST").length;
    await expect(client.writeSeoFields(created.id, "yoast", { title: "T", description: "D" })).rejects.toMatchObject({ code: "ALREADY_LIVE" });
    expect(server!.requests.filter((r) => r.method === "POST")).toHaveLength(before);
    expect(server!.state.posts[created.id].meta).toEqual({});
  });

  it("un refus 403 de WordPress sur les métadonnées donne « refusé » ; une panne serveur remonte", async () => {
    const refused = await setup({ namespaces: ["wp/v2", "yoast/v1"], forceStatus: { "POST posts/100": 403 } });
    const created = await refused.createDraft(payload);
    await expect(refused.writeSeoFields(created.id, "yoast", { title: "T" })).resolves.toBe(false);
    await server!.close();
    const broken = await setup({ namespaces: ["wp/v2", "yoast/v1"], forceStatus: { "POST posts/100": 500 } });
    const created2 = await broken.createDraft(payload);
    await expect(broken.writeSeoFields(created2.id, "yoast", { title: "T" })).rejects.toBeInstanceOf(WordPressError);
  });
});

