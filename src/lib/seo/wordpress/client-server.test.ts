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
