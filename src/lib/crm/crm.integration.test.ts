import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * CRM et événements contre une VRAIE base SQLite temporaire (migrations réelles appliquées) :
 * prospects, ciblage, invités, envoi d'invitations (transport simulé), réponse publique par lien, clôture, import.
 */

const sendFromAccount = vi.fn();
vi.mock("@/lib/email/send", () => ({ sendFromAccount: (...a: unknown[]) => sendFromAccount(...a) }));

let dir: string;
type Db = typeof import("@/lib/db");
let db: Db;
let contacts: typeof import("@/lib/crm/contacts");
let events: typeof import("@/lib/crm/events");
let products: typeof import("@/lib/crm/products");
let outreach: typeof import("@/lib/crm/outreach");
let rsvp: typeof import("@/lib/crm/rsvp");
let accountId: string;
let productId: string;

const inFuture = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "mc-crm-"));
  const url = `file:${join(dir, "test.db").replace(/\\/g, "/")}`;
  writeFileSync(join(dir,"test.db"),"");
  process.env.DATABASE_URL = url;
  process.env.APP_URL = "https://mc.test/";
  execFileSync(process.execPath, [join(process.cwd(), "node_modules/prisma/build/index.js"), "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  db = await import("@/lib/db");
  contacts = await import("@/lib/crm/contacts");
  events = await import("@/lib/crm/events");
  products = await import("@/lib/crm/products");
  outreach = await import("@/lib/crm/outreach");
  rsvp = await import("@/lib/crm/rsvp");
  accountId = (await db.prisma.account.create({ data: { label: "Test", email: "moi@mc.test", provider: "IMAP", settings: {}, credentialsEnc: "x", signature: "— L'équipe" } })).id;
  productId = (await products.createProduct({ name: "ImmoTopia", kind: "SERVICE", tagline: "Gérer vos biens" })).id;
}, 60_000);

afterAll(async () => {
  await db?.prisma.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const mkEvent = (over: Partial<Parameters<Awaited<typeof import("@/lib/crm/events")>["createEvent"]>[0]> = {}) =>
  events.createEvent({ title: "Soirée démo", productId, venueName: "Hôtel Ivoire", city: "Abidjan", startsAt: inFuture(10), ...over });
const mkContact = (firstName: string, over: Record<string, unknown> = {}) => contacts.createContact({ firstName, email: `${firstName.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}@x.ci`, ...over });

describe("prospects", () => {
  it("refuse deux prospects avec la même adresse (casse ignorée)", async () => {
    await contacts.createContact({ firstName: "Awa", email: "awa@x.ci" });
    await expect(contacts.createContact({ firstName: "Autre", email: "awa@x.ci" })).rejects.toMatchObject({ status: 409 });
  });

  it("journalise le changement d'étape et efface la relance d'un prospect gagné", async () => {
    const c = await mkContact("Moussa", { nextAction: "Rappeler", nextActionAt: inFuture(1) });
    await contacts.updateContact(c.id, { status: "QUALIFIED" });
    let d = await contacts.getContactDetail(c.id);
    expect(d.activities[0]).toMatchObject({ kind: "STATUS_CHANGE", summary: "Nouveau → Qualifié" });
    expect(d.contact.nextAction).toBe("Rappeler");
    await contacts.updateContact(c.id, { status: "WON" });
    d = await contacts.getContactDetail(c.id);
    expect(d.contact.nextAction).toBeNull();
    expect(d.contact.nextActionAt).toBeNull();
  });

  it("garde le motif de perte seulement tant que le prospect est perdu", async () => {
    const c = await mkContact("Koffi");
    await contacts.updateContact(c.id, { status: "LOST", lostReason: "Budget" });
    expect((await contacts.getContactDetail(c.id)).contact.lostReason).toBe("Budget");
    await contacts.updateContact(c.id, { status: "CONTACTED" });
    expect((await contacts.getContactDetail(c.id)).contact.lostReason).toBeNull();
  });

  it("filtre par étiquette exacte, par produit d'intérêt et par texte", async () => {
    const a = await mkContact("Tagueur", { tags: "vip, hôtel", company: "Zeta Immo", productIds: [productId] });
    await mkContact("Autre", { tags: "vipère" });
    const byTag = await contacts.listContacts({ tag: "vip", take: 50 });
    expect(byTag.contacts.map((c) => c.id)).toContain(a.id);
    expect(byTag.contacts.some((c) => c.tags.includes("vipère"))).toBe(false);
    expect((await contacts.listContacts({ productId, take: 50 })).contacts.map((c) => c.id)).toContain(a.id);
    expect((await contacts.listContacts({ q: "zeta immo", take: 50 })).contacts.map((c) => c.id)).toEqual([a.id]);
    expect((await contacts.listContacts({ take: 50 })).tags).toContain("hôtel");
  });

  it("une note ne change pas l'étape ; un appel passe « nouveau » à « contacté »", async () => {
    const c = await mkContact("Appel");
    await contacts.addActivity(c.id, { kind: "NOTE", summary: "Vu au salon" });
    expect((await contacts.getContactDetail(c.id)).contact.status).toBe("NEW");
    await contacts.addActivity(c.id, { kind: "CALL", summary: "Intéressé par la démo" });
    const d = await contacts.getContactDetail(c.id);
    expect(d.contact.status).toBe("CONTACTED");
    expect(d.contact.lastContactedAt).not.toBeNull();
  });

  it("supprime un prospect avec son historique", async () => {
    const c = await mkContact("Efface");
    await contacts.addActivity(c.id, { kind: "NOTE", summary: "x" });
    await contacts.deleteContact(c.id);
    await expect(contacts.getContactDetail(c.id)).rejects.toMatchObject({ status: 404 });
    expect(await db.prisma.contactActivity.count({ where: { contactId: c.id } })).toBe(0);
  });
});

describe("import", () => {
  it("crée, détecte les doublons (base et fichier), signale les adresses invalides et inscrit à l'événement", async () => {
    await contacts.createContact({ firstName: "Existant", email: "existant@x.ci" });
    const ev = await mkEvent();
    const r = await contacts.importContacts({
      contacts: [{ firstName: "Nouveau", email: "nouveau@x.ci" }, { firstName: "Existant", email: "EXISTANT@x.ci" }, { firstName: "Double", email: "nouveau@x.ci" }, { firstName: "Mauvais", email: "pas-un-email" }, { firstName: "SansMail" }],
      source: "EVENT",
      sourceDetail: "Salon Immo 2026",
      tags: "salon",
      eventId: ev.id,
    });
    expect(r).toMatchObject({ created: 2, duplicates: 2, addedToEvent: 3 }); // Nouveau, SansMail + l'existant déjà connu
    expect(r.invalid).toEqual([{ line: 4, reason: "adresse invalide « pas-un-email »" }]);
    const n = await db.prisma.contact.findUniqueOrThrow({ where: { email: "nouveau@x.ci" } });
    expect(n).toMatchObject({ source: "EVENT", sourceDetail: "Salon Immo 2026", tags: ",salon," });
  });
});

describe("événements et ciblage", () => {
  it("refuse un produit inconnu et une fin avant le début", async () => {
    await expect(mkEvent({ productId: "nope" })).rejects.toMatchObject({ status: 400 });
    await expect(mkEvent({ endsAt: inFuture(5) })).rejects.toMatchObject({ status: 400 });
  });

  it("cible par critères, sans désinscrits ni archivés, sans doublon d'invité", async () => {
    const ev = await mkEvent();
    const ok1 = await mkContact("Cible1", { tags: "cible-x", city: "Abidjan" });
    const ok2 = await mkContact("Cible2", { tags: "cible-x" });
    const out = await mkContact("Cible3", { tags: "cible-x" });
    const arch = await mkContact("Cible4", { tags: "cible-x" });
    await contacts.updateContact(out.id, { optOut: true });
    await contacts.updateContact(arch.id, { archived: true });

    const preview = await events.previewAudience(ev.id, { tags: ["cible-x"] });
    expect(preview).toMatchObject({ matching: 2, withEmail: 2, alreadyGuests: 0 });

    expect(await events.addGuests(ev.id, { target: { tags: ["cible-x"] } })).toEqual({ added: 2, skipped: 0 });
    expect(await events.addGuests(ev.id, { contactIds: [ok1.id, ok2.id], target: { tags: ["cible-x"] } })).toEqual({ added: 0, skipped: 2 });
    expect((await events.previewAudience(ev.id, { tags: ["cible-x"] })).alreadyGuests).toBe(2);
    expect((await events.previewAudience(ev.id, { tags: ["cible-x"], cities: ["abidjan"] })).matching).toBe(1);
    await expect(events.addGuests(ev.id, { target: {} })).rejects.toMatchObject({ status: 400 });
  });

  it("refuse de supprimer un produit présenté dans un événement, sauf à l'archiver", async () => {
    const p = await products.createProduct({ name: "Produit lié", kind: "PRODUCT" });
    await mkEvent({ productId: p.id });
    await expect(products.deleteProduct(p.id)).rejects.toMatchObject({ status: 409 });
    expect((await products.updateProduct(p.id, { archived: true })).archived).toBe(true);
    const free = await products.createProduct({ name: "Libre" });
    await expect(products.deleteProduct(free.id)).resolves.toBeUndefined();
  });
});

describe("envoi d'invitations", () => {
  const send = (eventId: string, over: Partial<Parameters<typeof outreach.sendEventMessages>[1]> = {}) =>
    outreach.sendEventMessages(eventId, { kind: "INVITATION", audience: "TARGETED", accountId, subject: "Invitation {{evenement}}", body: "Bonjour {{prenom}}, répondez : {{lien}}", ...over });

  it("invite les ciblés, personnalise chaque message, signe, et met l'état à jour", async () => {
    sendFromAccount.mockReset().mockResolvedValue({ ok: true, simulated: false, savedToSent: true });
    const ev = await mkEvent({ title: "Cocktail Cocody" });
    const a = await mkContact("Ama");
    const b = await mkContact("Bintou");
    await events.addGuestsByIds(ev.id, [a.id, b.id]);

    const r = await send(ev.id);
    expect(r).toMatchObject({ sent: 2, failed: 0, aborted: false, skippedAlready: 0 });
    expect(sendFromAccount).toHaveBeenCalledTimes(2);
    const call = sendFromAccount.mock.calls.map((c) => c[0] as { to: string[]; subject: string; text: string }).find((c) => c.text.includes("Bonjour Ama"))!;
    expect(call.subject).toBe("Invitation Cocktail Cocody");
    expect(call.text).toMatch(/répondez : https:\/\/mc\.test\/rsvp\/[A-Za-z0-9_-]{24}\n\n— L'équipe$/);

    const detail = await events.getEventDetail(ev.id);
    expect(detail.event.status).toBe("OPEN");
    expect(detail.guests.every((g) => g.status === "INVITED" && g.invitedAt)).toBe(true);
    expect((await contacts.getContactDetail(a.id)).contact.status).toBe("CONTACTED");
    expect(await db.prisma.outreachMessage.count({ where: { eventId: ev.id, status: "SENT" } })).toBe(2);

    // Un second envoi au même public ne réécrit à personne.
    sendFromAccount.mockClear();
    expect(await send(ev.id)).toMatchObject({ sent: 0 });
    expect(sendFromAccount).not.toHaveBeenCalled();
  });

  it("ne renvoie pas deux fois un rappel, sauf renvoi voulu pour un invité précis", async () => {
    sendFromAccount.mockReset().mockResolvedValue({ ok: true, simulated: false, savedToSent: true });
    const ev = await mkEvent();
    const c = await mkContact("Rappel");
    await events.addGuestsByIds(ev.id, [c.id]);
    const guest = (await events.getEventDetail(ev.id)).guests[0];
    await events.patchGuest(ev.id, guest.id, { status: "ACCEPTED" });

    const reminder = { kind: "REMINDER" as const, audience: "CONFIRMED" as const, subject: "Rappel", body: "À demain {{prenom}}" };
    expect(await send(ev.id, reminder)).toMatchObject({ sent: 1 });
    expect(await send(ev.id, reminder)).toMatchObject({ sent: 0, skippedAlready: 1 });
    expect(await send(ev.id, { ...reminder, guestIds: [guest.id] })).toMatchObject({ sent: 1 });
    expect((await events.getEventDetail(ev.id)).guests[0].remindedAt).not.toBeNull();
  });

  it("ignore les désinscrits et les prospects sans e-mail, et le dit", async () => {
    sendFromAccount.mockReset().mockResolvedValue({ ok: true, simulated: false, savedToSent: true });
    const ev = await mkEvent();
    const out = await mkContact("Parti");
    const none = await contacts.createContact({ firstName: "Sansmail" });
    const ok = await mkContact("Bon");
    await events.addGuestsByIds(ev.id, [out.id, none.id, ok.id]);
    await contacts.updateContact(out.id, { optOut: true });
    expect(await send(ev.id)).toMatchObject({ sent: 1, skippedOptOut: 1, skippedNoEmail: 1 });
  });

  it("exige le lien de réponse dans une invitation", async () => {
    const ev = await mkEvent();
    await expect(send(ev.id, { body: "Venez nombreux" })).rejects.toMatchObject({ status: 400 });
  });

  it("s'arrête après trois échecs d'affilée et garde la trace de l'erreur", async () => {
    sendFromAccount.mockReset().mockRejectedValue(Object.assign(new Error("Envoi impossible : mot de passe refusé"), { status: 502 }));
    const ev = await mkEvent();
    const ids = [];
    for (const n of ["F1", "F2", "F3", "F4", "F5"]) ids.push((await mkContact(n)).id);
    await events.addGuestsByIds(ev.id, ids);
    const r = await send(ev.id);
    expect(r).toMatchObject({ sent: 0, failed: 3, aborted: true, firstError: "Envoi impossible : mot de passe refusé" });
    const detail = await events.getEventDetail(ev.id);
    expect(detail.guests.filter((g) => g.status === "TARGETED")).toHaveLength(5); // personne n'est passé « invité »
    expect(detail.guests.filter((g) => g.lastError).length).toBe(3);
    expect(detail.event.status).toBe("DRAFT");
  });

  it("l'envoi d'essai part vers le compte expéditeur et n'écrit rien", async () => {
    sendFromAccount.mockReset().mockResolvedValue({ ok: true, simulated: false, savedToSent: true });
    const ev = await mkEvent();
    const c = await mkContact("Temoin");
    await events.addGuestsByIds(ev.id, [c.id]);
    const r = await send(ev.id, { test: true });
    expect(r).toMatchObject({ sent: 1, test: true });
    expect(sendFromAccount.mock.calls[0][0]).toMatchObject({ to: ["moi@mc.test"], subject: "[ESSAI] Invitation Soirée démo" });
    expect((await events.getEventDetail(ev.id)).guests[0].status).toBe("TARGETED");
    expect(await db.prisma.outreachMessage.count({ where: { eventId: ev.id } })).toBe(0);
  });

  it("compte les envois simulés d'un compte de démonstration à part", async () => {
    sendFromAccount.mockReset().mockResolvedValue({ ok: true, simulated: true, savedToSent: false });
    const ev = await mkEvent();
    await events.addGuestsByIds(ev.id, [(await mkContact("Demo")).id]);
    expect(await send(ev.id)).toMatchObject({ sent: 0, simulated: 1 });
    expect(await db.prisma.outreachMessage.count({ where: { eventId: ev.id, status: "SIMULATED" } })).toBe(1);
  });

  it("refuse d'inviter à un événement annulé", async () => {
    const ev = await mkEvent({ status: "CANCELLED" });
    await expect(send(ev.id)).rejects.toMatchObject({ status: 409 });
  });
});

describe("réponse publique par lien", () => {
  const tokenOf = async (eventId: string, guestIdx = 0) => {
    const g = (await events.getEventDetail(eventId)).guests[guestIdx];
    return g.rsvpUrl.split("/rsvp/")[1];
  };

  it("refuse un jeton inconnu ou mal formé, sans rien révéler", async () => {
    await expect(rsvp.getRsvpView("n'importe quoi")).rejects.toMatchObject({ status: 404 });
    await expect(rsvp.getRsvpView("a".repeat(24))).rejects.toMatchObject({ status: 404 });
  });

  it("montre l'événement et l'invité seulement, puis enregistre « je viens +2 » et l'historique", async () => {
    const ev = await mkEvent({ title: "Démo publique", description: "Programme" });
    const c = await mkContact("Fatou");
    await events.addGuestsByIds(ev.id, [c.id]);
    const token = await tokenOf(ev.id);

    const view = await rsvp.getRsvpView(token);
    expect(view).toMatchObject({ firstName: "Fatou", status: "TARGETED", closed: null, full: false });
    expect(view.event).toMatchObject({ title: "Démo publique", productName: "ImmoTopia", venueName: "Hôtel Ivoire" });
    expect(JSON.stringify(view)).not.toContain("@x.ci"); // pas d'e-mail, pas d'autres invités

    const after = await rsvp.respondRsvp(token, { response: "ACCEPTED", companions: 2 });
    expect(after).toMatchObject({ status: "ACCEPTED", companions: 2 });
    const detail = await events.getEventDetail(ev.id);
    expect(detail.event.counts).toMatchObject({ accepted: 1, headcount: 3 });
    expect(detail.guests[0].respondedAt).not.toBeNull();
    expect((await contacts.getContactDetail(c.id)).activities[0]).toMatchObject({ kind: "RSVP", eventTitle: "Démo publique" });

    // Il peut changer d'avis ; décliner remet les accompagnants à zéro.
    expect(await rsvp.respondRsvp(token, { response: "DECLINED", companions: 4 })).toMatchObject({ status: "DECLINED", companions: 0 });
  });

  it("respecte la capacité, accompagnants compris, et libère la place quand on décline", async () => {
    const ev = await mkEvent({ capacity: 3 });
    const ids = [(await mkContact("P1")).id, (await mkContact("P2")).id, (await mkContact("P3")).id];
    await events.addGuestsByIds(ev.id, ids);
    const [t1, t2, t3] = [await tokenOf(ev.id, 0), await tokenOf(ev.id, 1), await tokenOf(ev.id, 2)];

    await rsvp.respondRsvp(t1, { response: "ACCEPTED", companions: 1 }); // 2 places
    await expect(rsvp.respondRsvp(t2, { response: "ACCEPTED", companions: 1 })).rejects.toMatchObject({ status: 409, message: "Il ne reste que 1 place : réduisez le nombre d'accompagnants." });
    await rsvp.respondRsvp(t2, { response: "ACCEPTED", companions: 0 }); // complet
    expect((await rsvp.getRsvpView(t3)).full).toBe(true);
    await expect(rsvp.respondRsvp(t3, { response: "ACCEPTED", companions: 0 })).rejects.toMatchObject({ status: 409, message: "Désolé, il n'y a plus de place pour cet événement." });
    await rsvp.respondRsvp(t3, { response: "MAYBE", companions: 0 }); // « peut-être » ne prend pas de place
    await rsvp.respondRsvp(t1, { response: "DECLINED", companions: 0 });
    expect((await rsvp.getRsvpView(t3)).full).toBe(false);
  });

  it("ferme les réponses d'un événement annulé ou terminé", async () => {
    const ev = await mkEvent();
    await events.addGuestsByIds(ev.id, [(await mkContact("Tard")).id]);
    const token = await tokenOf(ev.id);
    await events.updateEvent(ev.id, { status: "CANCELLED" });
    expect((await rsvp.getRsvpView(token)).closed).toBe("CANCELLED");
    await expect(rsvp.respondRsvp(token, { response: "ACCEPTED", companions: 0 })).rejects.toMatchObject({ status: 409 });
  });

  it("la désinscription désinscrit partout et décline l'événement", async () => {
    sendFromAccount.mockReset().mockResolvedValue({ ok: true, simulated: false, savedToSent: true });
    const ev = await mkEvent();
    const c = await mkContact("Stop");
    await events.addGuestsByIds(ev.id, [c.id]);
    await rsvp.optOutByToken(await tokenOf(ev.id));
    const d = await contacts.getContactDetail(c.id);
    expect(d.contact.optOutAt).not.toBeNull();
    expect(d.participations[0].status).toBe("DECLINED");
    const ev2 = await mkEvent();
    await events.addGuestsByIds(ev2.id, [c.id]);
    expect(await outreach.sendEventMessages(ev2.id, { kind: "INVITATION", audience: "TARGETED", accountId, subject: "x", body: "{{lien}}" })).toMatchObject({ sent: 0, skippedOptOut: 1 });
  });

  it("fournit un fichier calendrier", async () => {
    const ev = await mkEvent({ title: "Agenda" });
    await events.addGuestsByIds(ev.id, [(await mkContact("Cal")).id]);
    const { ics } = await rsvp.rsvpIcs(await tokenOf(ev.id));
    expect(ics).toContain("SUMMARY:Agenda");
    expect(ics).toContain("LOCATION:Hôtel Ivoire\\, Abidjan");
  });
});

describe("pointage et clôture", () => {
  it("pointe les présents, clôture : les confirmés non pointés deviennent absents, les autres restent", async () => {
    const ev = await mkEvent({ startsAt: inFuture(-1) });
    const ids = [];
    for (const n of ["Pres", "Abs", "Mb", "Inv"]) ids.push((await mkContact(n)).id);
    await events.addGuestsByIds(ev.id, ids);
    const guests = (await events.getEventDetail(ev.id)).guests;
    await events.patchGuest(ev.id, guests[0].id, { status: "ACCEPTED" });
    await events.patchGuest(ev.id, guests[1].id, { status: "ACCEPTED" });
    await events.patchGuest(ev.id, guests[2].id, { status: "MAYBE" });
    await events.patchGuest(ev.id, guests[3].id, { status: "INVITED" });
    await events.patchGuest(ev.id, guests[0].id, { status: "ATTENDED", companions: 1 });

    expect(await events.closeEvent(ev.id)).toEqual({ noShow: 1 });
    const d = await events.getEventDetail(ev.id);
    expect(d.event.status).toBe("DONE");
    expect(d.guests.map((g) => g.status)).toEqual(["ATTENDED", "NO_SHOW", "MAYBE", "INVITED"]);
    expect(d.event.counts).toMatchObject({ attended: 1, noShow: 1, present: 2, showRate: 0.5 });
    expect((await contacts.getContactDetail(ids[0])).activities.some((a) => a.kind === "ATTENDANCE")).toBe(true);
  });

  it("exporte les invités en CSV", async () => {
    const ev = await mkEvent({ title: "Gala d'été" });
    await events.addGuestsByIds(ev.id, [(await mkContact("Export", { company: "=EVIL()" })).id]);
    const { filename, csv } = await events.exportEventCsv(ev.id);
    expect(filename).toBe("invites-gala-d-ete.csv");
    expect(csv.startsWith("\uFEFFPrénom;Nom;Entreprise")).toBe(true);
    expect(csv).toContain("'=EVIL()");
    expect(csv).toContain("Ciblé");
  });
});

describe("campagnes", () => {
  it("regroupe les événements et additionne leurs invités ; supprimer la campagne garde les événements", async () => {
    const camp = await events.createCampaign({ name: "Tournée Abidjan", productId });
    const e1 = await mkEvent({ campaignId: camp.id });
    const e2 = await mkEvent({ campaignId: camp.id });
    const c = await mkContact("Camp");
    await events.addGuestsByIds(e1.id, [c.id]);
    await events.addGuestsByIds(e2.id, [c.id, (await mkContact("Camp2")).id]);
    const detail = await events.getCampaignDetail(camp.id);
    expect(detail.campaign).toMatchObject({ eventCount: 2, productName: "ImmoTopia" });
    expect(detail.campaign.counts.total).toBe(3);
    expect(detail.events).toHaveLength(2);
    await events.deleteCampaign(camp.id);
    expect((await events.getEventDetail(e1.id)).event.campaignId).toBeNull();
  });
});
