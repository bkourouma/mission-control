import { describe, expect, it } from "vitest";
import {
  AUDIENCE_STATUSES,
  buildIcs,
  csvCell,
  DEFAULT_TEMPLATES,
  formatEventWhen,
  guestCounts,
  isEmptyTarget,
  normalizeTags,
  parseContactsCsv,
  parseCsv,
  parseTags,
  renderTemplate,
  tagNeedle,
  toCsv,
} from "@/lib/crm/core";

describe("étiquettes", () => {
  it("normalise : minuscules, sans doublon ni vide, virgules aux deux bouts", () => {
    expect(normalizeTags("VIP, hôtel ;  vip,, Abidjan ")).toBe(",vip,hôtel,abidjan,");
    expect(normalizeTags(["A", "a", " b "])).toBe(",a,b,");
    expect(normalizeTags("")).toBe("");
    expect(normalizeTags(null)).toBe("");
  });
  it("retrouve une étiquette exacte, jamais un morceau d'une autre", () => {
    const stored = normalizeTags("vip,immobilier");
    expect(stored.includes(tagNeedle("vip"))).toBe(true);
    expect(stored.includes(tagNeedle("imm"))).toBe(false);
    expect(parseTags(stored)).toEqual(["vip", "immobilier"]);
  });
  it("limite à 20 étiquettes de 30 caractères", () => {
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`).join(",");
    expect(parseTags(normalizeTags(many))).toHaveLength(20);
    expect(parseTags(normalizeTags("x".repeat(50)))[0]).toHaveLength(30);
  });
});

describe("entonnoir d'invitation", () => {
  const g = (status: Parameters<typeof guestCounts>[0][number]["status"], companions = 0) => ({ status, companions });
  it("compte chaque état, les personnes attendues et le taux d'acceptation", () => {
    const c = guestCounts([g("TARGETED"), g("INVITED"), g("INVITED"), g("ACCEPTED", 2), g("ACCEPTED"), g("MAYBE", 3), g("DECLINED")]);
    expect(c).toMatchObject({ total: 7, targeted: 1, invited: 2, awaiting: 2, accepted: 2, maybe: 1, declined: 1 });
    expect(c.headcount).toBe(4); // 3 (1+2) + 1 ; le « peut-être » n'est pas compté
    expect(c.acceptanceRate).toBeCloseTo(2 / 6); // 6 invités (hors ciblés), 2 ont dit oui
  });
  it("mesure la présence : présents sur (présents + absents)", () => {
    const c = guestCounts([g("ATTENDED", 1), g("ATTENDED"), g("NO_SHOW"), g("NO_SHOW")]);
    expect(c.present).toBe(3);
    expect(c.showRate).toBe(0.5);
    expect(c.acceptanceRate).toBe(1); // jamais au-dessus de 100 %
  });
  it("ne divise pas par zéro", () => {
    expect(guestCounts([])).toMatchObject({ total: 0, acceptanceRate: 0, showRate: 0, headcount: 0 });
  });
});

describe("publics d'envoi", () => {
  it("chaque public correspond à des états précis", () => {
    expect(AUDIENCE_STATUSES.TARGETED).toEqual(["TARGETED"]);
    expect(AUDIENCE_STATUSES.PENDING).toEqual(["INVITED"]);
    expect(AUDIENCE_STATUSES.CONFIRMED).toEqual(["ACCEPTED", "MAYBE"]);
  });
  it("un ciblage vide est reconnu comme vide", () => {
    expect(isEmptyTarget(null)).toBe(true);
    expect(isEmptyTarget({})).toBe(true);
    expect(isEmptyTarget({ tags: [], companyContains: "  " })).toBe(true);
    expect(isEmptyTarget({ cities: ["Abidjan"] })).toBe(false);
  });
});

describe("modèles de message", () => {
  const vars = { prenom: "Awa", lien: "https://x.test/rsvp/abc" };
  it("remplace les variables, quelle que soit la casse ou l'espacement", () => {
    expect(renderTemplate("Bonjour {{prenom}} / {{ Prenom }} : {{lien}}", vars)).toBe("Bonjour Awa / Awa : https://x.test/rsvp/abc");
  });
  it("laisse une variable inconnue visible plutôt que de l'effacer", () => {
    expect(renderTemplate("Salut {{inconnue}}", vars)).toBe("Salut {{inconnue}}");
  });
  it("l'invitation par défaut contient le lien de réponse", () => {
    expect(DEFAULT_TEMPLATES.INVITATION.body).toContain("{{lien}}");
  });
  it("écrit la date dans le fuseau demandé", () => {
    // 18:30 à Abidjan (UTC+0) = 19:30 à Paris en hiver.
    expect(formatEventWhen("2026-12-12T18:30:00Z", "Africa/Abidjan")).toEqual({ date: "samedi 12 décembre 2026", time: "18h30" });
    expect(formatEventWhen("2026-12-12T18:30:00Z", "Europe/Paris").time).toBe("19h30");
    expect(formatEventWhen("2026-12-12T09:00:00Z", "Africa/Abidjan").time).toBe("9h");
  });
});

describe("calendrier .ics", () => {
  const ics = buildIcs({ uid: "ev1", title: "Démo; ImmoTopia, hôtel", description: "Ligne 1\nLigne 2", location: "Hôtel Ivoire", start: new Date("2026-12-12T18:30:00Z"), now: new Date("2026-11-01T00:00:00Z") });
  it("échappe les caractères spéciaux et finit chaque ligne par CRLF", () => {
    expect(ics).toContain("SUMMARY:Démo\\; ImmoTopia\\, hôtel");
    expect(ics).toContain("DESCRIPTION:Ligne 1\\nLigne 2");
    expect(ics.split("\r\n").length).toBeGreaterThan(8);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });
  it("met la fin à +2 h par défaut, en UTC", () => {
    expect(ics).toContain("DTSTART:20261212T183000Z");
    expect(ics).toContain("DTEND:20261212T203000Z");
  });
  it("plie les lignes longues à 75 caractères", () => {
    const long = buildIcs({ uid: "x", title: "T".repeat(200), start: new Date(0) });
    for (const line of long.split("\r\n")) expect(line.length).toBeLessThanOrEqual(75);
  });
});

describe("CSV", () => {
  it("neutralise les formules et protège les séparateurs", () => {
    expect(csvCell("=CMD()")).toBe("'=CMD()");
    expect(csvCell("-12")).toBe("-12"); // un vrai nombre reste un nombre
    expect(csvCell('a;b "c"')).toBe('"a;b ""c"""');
    expect(csvCell(null)).toBe("");
  });
  it("écrit avec BOM et point-virgule (Excel français)", () => {
    expect(toCsv([["a", "b"], ["1", "x;y"]])).toBe('\uFEFFa;b\r\n1;"x;y"\r\n');
  });
  it("lit les trois séparateurs, les guillemets et les lignes vides", () => {
    expect(parseCsv("a;b\r\n1;2\r\n\r\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a,b\n\"x, y\",\"il dit \"\"oui\"\"\"")).toEqual([["a", "b"], ["x, y", 'il dit "oui"']]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("import de prospects", () => {
  it("reconnaît les en-têtes français et anglais, accents ou non", () => {
    const r = parseContactsCsv("Prénom;Nom;E-mail;Téléphone;Société;Fonction;Ville\nAwa;Koné;AWA@Exemple.com;0102030405;Immo SA;Directrice;Abidjan");
    expect(r.recognized).toHaveLength(7);
    expect(r.rows[0].contact).toEqual({ firstName: "Awa", lastName: "Koné", email: "awa@exemple.com", phone: "0102030405", company: "Immo SA", jobTitle: "Directrice", city: "Abidjan" });
  });
  it("sépare un « nom complet » en prénom et nom", () => {
    const r = parseContactsCsv("Name,Email\nJean Paul Kouassi,jp@x.ci");
    expect(r.rows[0].contact).toMatchObject({ firstName: "Jean", lastName: "Paul Kouassi", email: "jp@x.ci" });
  });
  it("signale les lignes inutilisables sans bloquer les autres", () => {
    const r = parseContactsCsv("prenom,email,ville\nAwa,pas-un-email,\n,,Paris\nMoussa,m@x.ci,");
    expect(r.rows[0]).toMatchObject({ line: 2, contact: null });
    expect(r.rows[0].error).toContain("invalide");
    expect(r.rows[1].contact).toBeNull();
    expect(r.rows[2].contact?.firstName).toBe("Moussa");
  });
  it("utilise la partie locale de l'e-mail quand le prénom manque", () => {
    expect(parseContactsCsv("email\nawa.kone@x.ci").rows[0].contact?.firstName).toBe("awa.kone");
  });
  it("liste les colonnes ignorées", () => {
    expect(parseContactsCsv("prenom,couleur favorite\nAwa,bleu").unrecognized).toEqual(["couleur favorite"]);
  });
});
