import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lireReglagesPiecesJointes, type ReglagesPiecesJointes } from "./config";

/** Pièces jointes du chat contre une VRAIE base SQLite temporaire et un VRAI dossier temporaire. */

const toUrl = (file: string) => "file:" + file.split("\\").join("/");
let dir: string;
let db: typeof import("@/lib/db");
let svc: typeof import("./service");
let reglages: ReglagesPiecesJointes;

const pdf = (n = 0) => Buffer.from(`%PDF-1.7\n% test ${n}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-chat-pj-"));
  const url = toUrl(join(dir, "chat.db"));
  process.env.DATABASE_URL = url;
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
  db = await import("@/lib/db");
  svc = await import("./service");
  reglages = { ...lireReglagesPiecesJointes({}), dossier: join(dir, "stock") };
}, 120_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

let conv: string;
let autre: string;
let siteId: string;
beforeEach(async () => {
  await db.prisma.seoChatAttachment.deleteMany();
  await db.prisma.seoChatConversation.deleteMany();
  rmSync(reglages.dossier, { recursive: true, force: true });
  await db.prisma.site.deleteMany();
  const site = await db.prisma.site.create({ data: { name: "A", domain: "a.test", scopeValue: "a.test" } });
  siteId = site.id;
  conv = (await db.prisma.seoChatConversation.create({ data: { siteId } })).id;
  autre = (await db.prisma.seoChatConversation.create({ data: { siteId } })).id;
});

const fichiersSurDisque = () => {
  try {
    return readdirSync(reglages.dossier, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
  } catch {
    return 0;
  }
};
const ajouter = (nom: string, contenu: Buffer, id = conv, r = reglages, extra = {}) => svc.ajouterPieceJointe({ conversationId: id, nom, contenu }, { reglages: r, ...extra });

describe("ajouterPieceJointe", () => {
  it("accepte un PDF : ligne en base, fichier sur disque, type canonique, hash, aucun chemin dans le DTO", async () => {
    const r = await ajouter("Rapport final.pdf", pdf(1));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.piece).toMatchObject({ nom: "Rapport final.pdf", mime: "application/pdf", messageId: null, statutExtraction: "EN_ATTENTE", statutAntivirus: "NON_ANALYSE" });
    expect(r.piece.hashSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(r.piece)).not.toMatch(/cheminStockage|texteExtrait/);
    expect(fichiersSurDisque()).toBe(1);
    const ligne = await db.prisma.seoChatAttachment.findUniqueOrThrow({ where: { id: r.piece.id } });
    expect(ligne.siteId).toBe(siteId);
    expect(ligne.cheminStockage).toMatch(/^\d{4}-\d{2}\/[0-9a-f]{48}$/);
  });

  it("refuse un type invalide : rien sur disque, rien en base", async () => {
    const r = await ajouter("virus.pdf", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(50, 7)]));
    expect(r).toMatchObject({ ok: false, code: "FORMAT_NON_AUTORISE" });
    expect(await db.prisma.seoChatAttachment.count()).toBe(0);
    expect(fichiersSurDisque()).toBe(0);
  });

  it("refuse un fichier trop gros et un PDF chiffré", async () => {
    const petit = { ...reglages, tailleMaxOctets: 100 };
    expect(await ajouter("a.pdf", Buffer.concat([pdf(), Buffer.alloc(200)]), conv, petit)).toMatchObject({ ok: false, code: "TROP_GROS" });
    const chiffre = Buffer.from("%PDF-1.6\ntrailer\n<< /Encrypt 3 0 R >>\n%%EOF\n");
    expect(await ajouter("b.pdf", chiffre)).toMatchObject({ ok: false, code: "FICHIER_CHIFFRE" });
    expect(fichiersSurDisque()).toBe(0);
  });

  it("image : extraction non demandée (OCR désactivé par défaut)", async () => {
    const r = await ajouter("schema.png", png);
    expect(r.ok && r.piece.statutExtraction).toBe("NON_EXTRAIT");
    const avecOcr = await ajouter("schema2.png", png, conv, { ...reglages, ocr: true });
    expect(avecOcr.ok && avecOcr.piece.statutExtraction).toBe("EN_ATTENTE");
  });

  it("limite le nombre de pièces en attente par message", async () => {
    const r = { ...reglages, fichiersMaxParMessage: 2 };
    expect((await ajouter("1.pdf", pdf(1), conv, r)).ok).toBe(true);
    expect((await ajouter("2.pdf", pdf(2), conv, r)).ok).toBe(true);
    expect(await ajouter("3.pdf", pdf(3), conv, r)).toMatchObject({ ok: false, code: "TROP_DE_FICHIERS" });
    expect((await ajouter("autre.pdf", pdf(4), autre, r)).ok).toBe(true); // l'autre conversation a sa propre limite
  });

  it("quota mensuel par site : atteint, libéré par un retrait, et remis à zéro le mois suivant", async () => {
    const taille = pdf(1).length;
    const r = { ...reglages, quotaSiteMoisOctets: taille * 2 + 5 };
    const t = { maintenant: () => new Date("2026-12-10T10:00:00Z") };
    const a = await ajouter("1.pdf", pdf(1), conv, r, t);
    expect((await ajouter("2.pdf", pdf(2), conv, r, t)).ok).toBe(true);
    expect(await ajouter("3.pdf", pdf(3), autre, r, t)).toMatchObject({ ok: false, code: "QUOTA_ATTEINT" }); // même site : quota partagé
    if (a.ok) await svc.retirerPieceEnAttente(conv, a.piece.id, { reglages: r });
    expect((await ajouter("3.pdf", pdf(3), autre, r, t)).ok).toBe(true);
    expect((await ajouter("4.pdf", pdf(4), conv, r, { maintenant: () => new Date("2027-01-02T10:00:00Z") })).ok).toBe(true);
  });

  it("antivirus : infecté refusé, indisponible refusé (échec fermé), sain noté", async () => {
    const infecte = await ajouter("a.pdf", pdf(), conv, reglages, { antivirus: async () => ({ statut: "INFECTE", signature: "Eicar" }) });
    expect(infecte).toMatchObject({ ok: false, code: "ANTIVIRUS" });
    const dehors = await ajouter("b.pdf", pdf(), conv, reglages, { antivirus: async () => ({ statut: "INDISPONIBLE", detail: "x" }) });
    expect(dehors).toMatchObject({ ok: false, code: "ANTIVIRUS_INDISPONIBLE" });
    expect(fichiersSurDisque()).toBe(0);
    const sain = await ajouter("c.pdf", pdf(), conv, reglages, { antivirus: async () => ({ statut: "SAIN" }) });
    expect(sain.ok && sain.piece.statutAntivirus).toBe("SAIN");
  });

  it("conversation inconnue : erreur", async () => {
    await expect(ajouter("a.pdf", pdf(), "inconnue")).rejects.toMatchObject({ code: "CONVERSATION_INTROUVABLE" });
  });
});

describe("isolation, lecture, retrait, rattachement", () => {
  it("une pièce n'est lisible, listée ou retirable que depuis SA conversation", async () => {
    const r = await ajouter("a.pdf", pdf(1));
    if (!r.ok) throw new Error("ajout");
    expect(await svc.lirePieceJointe(autre, r.piece.id)).toBeNull();
    expect(await svc.lireContenuPieceJointe(autre, r.piece.id, { reglages })).toBeNull();
    expect(await svc.listerPiecesJointes(autre)).toEqual([]);
    expect(await svc.retirerPieceEnAttente(autre, r.piece.id, { reglages })).toBe("INTROUVABLE");
    const lu = await svc.lireContenuPieceJointe(conv, r.piece.id, { reglages });
    expect(lu?.contenu.equals(pdf(1))).toBe(true);
  });

  it("retrait d'une pièce en attente : ligne et fichier supprimés", async () => {
    const r = await ajouter("a.pdf", pdf(1));
    if (!r.ok) throw new Error("ajout");
    expect(await svc.retirerPieceEnAttente(conv, r.piece.id, { reglages })).toBe("RETIREE");
    expect(await db.prisma.seoChatAttachment.count()).toBe(0);
    expect(fichiersSurDisque()).toBe(0);
  });

  it("rattachement au message : seules les pièces libres de la conversation ; ensuite plus de retrait libre", async () => {
    const a = await ajouter("a.pdf", pdf(1));
    const b = await ajouter("b.pdf", pdf(2), autre);
    if (!a.ok || !b.ok) throw new Error("ajout");
    const msg = await db.prisma.seoChatMessage.create({ data: { conversationId: conv, role: "UTILISATEUR", content: "salut" } });
    await expect(svc.verifierPiecesAEnvoyer(conv, [a.piece.id, b.piece.id], { reglages })).rejects.toMatchObject({ code: "PIECES_JOINTES_INVALIDES" });
    expect(await svc.verifierPiecesAEnvoyer(conv, [a.piece.id, a.piece.id], { reglages })).toEqual([a.piece.id]);
    expect(await svc.rattacherAuMessage(conv, msg.id, [a.piece.id, b.piece.id])).toBe(1); // b est d'une autre conversation
    expect((await svc.lirePieceJointe(conv, a.piece.id))?.messageId).toBe(msg.id);
    expect(await svc.retirerPieceEnAttente(conv, a.piece.id, { reglages })).toBe("DEJA_ENVOYEE");
    await expect(svc.verifierPiecesAEnvoyer(conv, [a.piece.id], { reglages })).rejects.toMatchObject({ code: "PIECES_JOINTES_INVALIDES" });
  });

  it("supprimer la conversation emporte ses pièces en base", async () => {
    await ajouter("a.pdf", pdf(1));
    await db.prisma.seoChatConversation.delete({ where: { id: conv } });
    expect(await db.prisma.seoChatAttachment.count()).toBe(0);
  });
});

describe("routes HTTP", () => {
  const ctx = (id: string, pjId?: string) => ({ params: Promise.resolve(pjId ? { id, pjId } : { id }) }) as never;
  const multipart = (fichiers: { nom: string; contenu: Buffer }[]) => {
    const f = new FormData();
    for (const x of fichiers) f.append("fichiers", new File([new Uint8Array(x.contenu)], x.nom));
    return new Request("http://localhost/api/x", { method: "POST", body: f });
  };

  it("POST : accepte les bons fichiers, refuse les mauvais, 400 si tous refusés", async () => {
    const route = await import("@/app/api/seo/superviseur/chat/conversations/[id]/pieces-jointes/route");
    const ok = await route.POST(multipart([{ nom: "a.pdf", contenu: pdf(1) }, { nom: "faux.pdf", contenu: Buffer.from("MZ....") }]), ctx(conv));
    expect(ok.status).toBe(201);
    const corps = await ok.json();
    expect(corps.piecesJointes).toHaveLength(1);
    expect(corps.refus).toMatchObject([{ nom: "faux.pdf", code: "EXTENSION_INCOHERENTE" }]);
    const tous = await route.POST(multipart([{ nom: "faux.pdf", contenu: Buffer.from("MZ....") }]), ctx(conv));
    expect(tous.status).toBe(400);
    expect((await tous.json()).code).toBe("FICHIER_REFUSE");
    expect((await route.POST(multipart([{ nom: "a.pdf", contenu: pdf() }]), ctx("inconnue"))).status).toBe(404);
    expect((await route.POST(new Request("http://localhost/x", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), ctx(conv))).status).toBe(400);
    const liste = await (await route.GET(new Request("http://localhost/x"), ctx(conv))).json();
    expect(liste.piecesJointes).toHaveLength(1);
  });

  it("GET d'une pièce : téléchargement forcé, nosniff, type canonique ; 404 depuis une autre conversation ; DELETE", async () => {
    const liste = await import("@/app/api/seo/superviseur/chat/conversations/[id]/pieces-jointes/route");
    const une = await import("@/app/api/seo/superviseur/chat/conversations/[id]/pieces-jointes/[pjId]/route");
    const cree = await (await liste.POST(multipart([{ nom: "é\"x.pdf", contenu: pdf(1) }]), ctx(conv))).json();
    const id = cree.piecesJointes[0].id as string;
    const rep = await une.GET(new Request("http://localhost/x"), ctx(conv, id));
    expect(rep.status).toBe(200);
    expect(rep.headers.get("content-type")).toBe("application/pdf");
    expect(rep.headers.get("content-disposition")).toMatch(/^attachment;/);
    expect(rep.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await rep.arrayBuffer()).equals(pdf(1))).toBe(true);
    expect((await une.GET(new Request("http://localhost/x"), ctx(autre, id))).status).toBe(404);
    expect((await une.DELETE(new Request("http://localhost/x", { method: "DELETE" }), ctx(autre, id))).status).toBe(404);
    expect((await une.DELETE(new Request("http://localhost/x", { method: "DELETE" }), ctx(conv, id))).status).toBe(200);
    expect((await une.GET(new Request("http://localhost/x"), ctx(conv, id))).status).toBe(404);
  });
});
