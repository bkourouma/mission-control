import { describe, expect, it } from "vitest";
import { analyzeEmail, priorityFromScore, summarize, type AnalysisInput } from "@/lib/email/analyze";

const base: AnalysisInput = {
  subject: "",
  fromAddress: "marie@client.com",
  fromName: "Marie",
  to: ["moi@exemple.com"],
  bodyText: "",
  snippet: "",
  labels: [],
  isBulk: false,
  isStarred: false,
  accountEmail: "moi@exemple.com",
};
const mail = (over: Partial<AnalysisInput>) => ({ ...base, ...over });

describe("priorityFromScore", () => {
  it("respecte les seuils", () => {
    expect(priorityFromScore(0)).toBe("LOW");
    expect(priorityFromScore(14)).toBe("LOW");
    expect(priorityFromScore(15)).toBe("NORMAL");
    expect(priorityFromScore(45)).toBe("HIGH");
    expect(priorityFromScore(70)).toBe("URGENT");
  });
});

describe("analyzeEmail — priorité", () => {
  it("un message humain ordinaire est NORMAL", () => {
    const a = analyzeEmail(mail({ subject: "Point sur le projet", bodyText: "On se voit jeudi pour en discuter." }));
    expect(a.priority).toBe("NORMAL");
  });

  it("« URGENT » + échéance dans l'objet → URGENT", () => {
    const a = analyzeEmail(mail({ subject: "URGENT : validation avant demain midi", bodyText: "Peux-tu confirmer ?" }));
    expect(a.priority).toBe("URGENT");
    expect(a.reasons).toContain("Formulation d'urgence");
    expect(a.reasons).toContain("Échéance mentionnée");
  });

  it("gère les accents et la casse (« Échéance », « Dernier rappel »)", () => {
    const a = analyzeEmail(mail({ subject: "Dernier rappel — Échéance de vendredi" }));
    expect(["HIGH", "URGENT"]).toContain(a.priority);
  });

  it("fonctionne en anglais", () => {
    const a = analyzeEmail(mail({ subject: "Action required: contract deadline tomorrow", fromAddress: "legal@corp.com" }));
    expect(a.priority).toBe("URGENT");
  });

  it("une alerte de sécurité automatique est au moins HIGH", () => {
    const a = analyzeEmail(
      mail({ subject: "Alerte de sécurité : nouvelle connexion sur votre compte", fromAddress: "no-reply@accounts.google.com", isBulk: true }),
    );
    expect(["HIGH", "URGENT"]).toContain(a.priority);
    expect(a.reasons).toContain("Alerte de sécurité");
  });

  it("un problème de paiement est remonté", () => {
    const a = analyzeEmail(mail({ subject: "Échec du paiement de votre abonnement", fromAddress: "billing@saas.io", isBulk: true }));
    expect(["HIGH", "URGENT"]).toContain(a.priority);
  });

  it("un incident serveur est remonté", () => {
    const a = analyzeEmail(mail({ subject: "Le serveur prod est down", fromAddress: "monitoring@vps.io", isBulk: true }));
    expect(["HIGH", "URGENT"]).toContain(a.priority);
    expect(a.reasons).toContain("Incident / erreur technique");
  });

  it("une newsletter qui crie « dernière chance » reste LOW", () => {
    const a = analyzeEmail(
      mail({
        subject: "URGENT : dernière chance, -50% aujourd'hui seulement !",
        fromAddress: "newsletter@boutique.com",
        isBulk: true,
        labels: ["CATEGORY_PROMOTIONS"],
      }),
    );
    expect(a.priority).toBe("LOW");
    expect(a.score).toBeLessThanOrEqual(14);
  });

  it("une notification automatique non promotionnelle ne dépasse jamais « normal »", () => {
    const a = analyzeEmail(
      mail({ subject: "URGENT : votre offre expire demain", fromAddress: "newsletter@outil.io", isBulk: true }),
    );
    expect(a.priority).toBe("NORMAL");
  });

  it("contact@ et support@ ne sont pas traités comme des newsletters", () => {
    const a = analyzeEmail(mail({ fromAddress: "contact@petite-entreprise.fr", subject: "Votre demande" }));
    expect(a.priority).toBe("NORMAL");
  });

  it("un VIP fait monter la priorité", () => {
    const a = analyzeEmail(mail({ fromAddress: "patron@acme.com", subject: "Bonjour" }), { vipSenders: ["@acme.com"] });
    expect(a.priority).toBe("HIGH");
    expect(a.reasons).toContain("Expéditeur prioritaire (VIP)");
  });

  it("un VIP + urgence → URGENT", () => {
    const a = analyzeEmail(mail({ fromAddress: "patron@acme.com", subject: "Urgent : appelle-moi" }), { vipSenders: ["patron@acme.com"] });
    expect(a.priority).toBe("URGENT");
  });

  it("le label Gmail IMPORTANT et le favori comptent", () => {
    const a = analyzeEmail(mail({ subject: "Proposition", labels: ["IMPORTANT"], isStarred: true }));
    expect(a.priority).toBe("HIGH");
  });

  it("une simple question dans l'objet ajoute un signal léger", () => {
    const a = analyzeEmail(mail({ subject: "Tu es dispo demain ?" }));
    expect(a.score).toBeGreaterThan(analyzeEmail(mail({ subject: "Tu es dispo" })).score);
  });

  it("le score reste borné entre 0 et 100", () => {
    const a = analyzeEmail(
      mail({
        subject: "URGENT action required deadline demain facture impayée serveur down alerte de sécurité ?",
        labels: ["IMPORTANT"],
        isStarred: true,
        fromAddress: "vip@x.com",
      }),
      { vipSenders: ["vip@x.com"] },
    );
    expect(a.score).toBeLessThanOrEqual(100);
    expect(a.score).toBeGreaterThanOrEqual(0);
  });
});

describe("summarize", () => {
  it("ignore salutation, citation et signature", () => {
    const body = [
      "Bonjour Baba,",
      "",
      "Je te confirme que la livraison des pagnes est prévue mardi matin à Conakry. Peux-tu valider l'adresse ?",
      "",
      "Cordialement,",
      "Marie",
      "",
      "Le 12 mars 2026 à 10:04, Baba a écrit :",
      "> Bonjour, où en est ma commande ?",
    ].join("\n");
    // Première phrase, déjà assez informative (≥ 60 car.) : on s'arrête là.
    expect(summarize("Re: Commande", body, "")).toBe("Je te confirme que la livraison des pagnes est prévue mardi matin à Conakry.");
  });

  it("cumule les phrases courtes jusqu'à un résumé utile", () => {
    expect(summarize("x", "Salut. Réunion déplacée. Nouvelle heure : 15h en salle B.", "")).toBe(
      "Salut. Réunion déplacée. Nouvelle heure : 15h en salle B.",
    );
  });

  it("ignore un message cité en anglais et « Sent from my iPhone »", () => {
    const body = "Sounds good, let's ship it on Friday.\n\nSent from my iPhone\n\nOn Mon, Mar 3, Bob <b@x.com> wrote:\n> Are we ready?";
    expect(summarize("Re: launch", body, "")).toBe("Sounds good, let's ship it on Friday.");
  });

  it("tronque à 140 caractères avec une ellipse", () => {
    const long = "Voici une phrase interminable ".repeat(20);
    const out = summarize("x", long, "");
    expect(out.length).toBeLessThanOrEqual(140);
    expect(out.endsWith("…")).toBe(true);
  });

  it("retombe sur l'extrait puis sur l'objet", () => {
    expect(summarize("Objet seul", "", "Un extrait suffisant ici")).toBe("Un extrait suffisant ici");
    expect(summarize("Objet seul", "", "")).toBe("Objet seul");
  });

  it("saute les lignes de liens et de séparateurs", () => {
    const body = "https://exemple.com/track/abc\n-----\nVotre colis est arrivé au point relais.";
    expect(summarize("Colis", body, "")).toBe("Votre colis est arrivé au point relais.");
  });
});
