import { describe, expect, it } from "vitest";
import { decodeMimeWords, fold, htmlToText, parseAddress, parseAddressList, truncate } from "@/lib/email/text";

describe("decodeMimeWords", () => {
  it("décode le base64 UTF-8", () => {
    expect(decodeMimeWords("=?UTF-8?B?w4l0w6k=?=")).toBe("Été");
  });
  it("décode le quoted-printable", () => {
    expect(decodeMimeWords("=?UTF-8?Q?Facture_n=C2=B0_42?=")).toBe("Facture n° 42");
  });
  it("gère les mots encodés adjacents et le texte mixte", () => {
    expect(decodeMimeWords("Re: =?UTF-8?Q?R=C3=A9union?= =?UTF-8?Q?_demain?=")).toBe("Re: Réunion demain");
  });
  it("gère un autre charset (latin1)", () => {
    expect(decodeMimeWords("=?ISO-8859-1?Q?caf=E9?=")).toBe("café");
  });
  it("laisse un texte normal intact", () => {
    expect(decodeMimeWords("Bonjour tout le monde")).toBe("Bonjour tout le monde");
  });
});

describe("parseAddress", () => {
  it("lit « Nom <adresse> »", () => {
    expect(parseAddress('"Dupont, Marie" <Marie@Exemple.com>')).toEqual({ name: "Dupont, Marie", address: "marie@exemple.com" });
  });
  it("lit un nom encodé", () => {
    expect(parseAddress("=?UTF-8?B?w4lsb2Rp?= <elodie@x.fr>")).toEqual({ name: "Élodi", address: "elodie@x.fr" });
  });
  it("lit une adresse nue", () => {
    expect(parseAddress("solo@x.io")).toEqual({ address: "solo@x.io" });
  });
  it("renvoie null si rien d'exploitable", () => {
    expect(parseAddress("")).toBeNull();
    expect(parseAddress(undefined)).toBeNull();
  });
  it("liste plusieurs destinataires", () => {
    expect(parseAddressList('"A, B" <a@x.com>, c@y.com')).toEqual(["a@x.com", "c@y.com"]);
  });
});

describe("htmlToText", () => {
  it("retire balises, styles et scripts, conserve les paragraphes", () => {
    const html = "<style>p{color:red}</style><p>Bonjour&nbsp;Marie</p><p>Voici l&#39;info &amp; le lien</p><script>alert(1)</script>";
    expect(htmlToText(html)).toBe("Bonjour Marie\nVoici l'info & le lien");
  });
});

describe("truncate / fold", () => {
  it("coupe à un espace et ajoute une ellipse", () => {
    const out = truncate("un deux trois quatre cinq six sept", 20);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(20);
  });
  it("ne touche pas un texte court", () => {
    expect(truncate("court", 20)).toBe("court");
  });
  it("retire accents et casse", () => {
    expect(fold("ÉCHÉANCE d’Août")).toBe("echeance d'aout");
  });
});
