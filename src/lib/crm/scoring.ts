import type { Contact, ContactActivity, Event, EventGuest, OutreachMessage } from "@/generated/prisma/client";

export interface ScoreBreakdown {
  score: number; // 0 à 100
  tier: "HOT" | "WARM" | "COLD";
  factors: { label: string; points: number }[];
}

interface ScoringInput {
  contact: Pick<Contact, "status" | "email" | "phone" | "company" | "optOutAt" | "lastContactedAt"> & {
    activities?: Pick<ContactActivity, "kind" | "createdAt">[];
    guests?: (Pick<EventGuest, "status" | "respondedAt" | "attendedAt"> & {
      event?: Pick<Event, "startsAt" | "title">;
    })[];
    messages?: Pick<OutreachMessage, "status" | "sentAt">[];
  };
}

/**
 * Calcule un score d'engagement prospect prédictif sur 100 :
 * - Profil / Complétude (coordonnées, entreprise)
 * - Statut dans le pipeline
 * - Historique des événements (acceptations, présence réelle aux événements)
 * - Récence et régularité des interactions (appels, rdv, messages)
 * - Pénalités (désinscription, perte, inactivité)
 */
export function calculateLeadScore(input: ScoringInput): ScoreBreakdown {
  const { contact } = input;
  let score = 20; // Base de départ
  const factors: { label: string; points: number }[] = [];

  // Si le contact est désinscrit ou archivé/perdu
  if (contact.optOutAt) {
    return {
      score: 0,
      tier: "COLD",
      factors: [{ label: "Prospect désinscrit (Opt-out)", points: -100 }],
    };
  }

  // 1. Profil & Coordonnées (+15 pts max)
  if (contact.email && contact.phone) {
    score += 10;
    factors.push({ label: "E-mail et téléphone renseignés", points: +10 });
  } else if (contact.email || contact.phone) {
    score += 5;
    factors.push({ label: "Coordonnées partielles", points: +5 });
  }

  if (contact.company) {
    score += 5;
    factors.push({ label: "Entreprise identifiée", points: +5 });
  }

  // 2. Statut dans le cycle CRM (+35 pts max)
  switch (contact.status) {
    case "WON":
      score += 40;
      factors.push({ label: "Client actif (Gagné)", points: +40 });
      break;
    case "NEGOTIATION":
      score += 35;
      factors.push({ label: "En cours de négociation", points: +35 });
      break;
    case "PROPOSAL":
      score += 25;
      factors.push({ label: "Proposition commerciale en cours", points: +25 });
      break;
    case "QUALIFIED":
      score += 15;
      factors.push({ label: "Prospect qualifié", points: +15 });
      break;
    case "CONTACTED":
      score += 5;
      factors.push({ label: "Premier contact établi", points: +5 });
      break;
    case "LOST":
      score -= 20;
      factors.push({ label: "Opportunité perdue", points: -20 });
      break;
    case "NEW":
    default:
      break;
  }

  // 3. Participations aux événements (+35 pts max)
  const guests = contact.guests ?? [];
  let attendedCount = 0;
  let acceptedCount = 0;
  let noShowCount = 0;

  for (const g of guests) {
    if (g.status === "ATTENDED") attendedCount++;
    else if (g.status === "ACCEPTED") acceptedCount++;
    else if (g.status === "NO_SHOW") noShowCount++;
  }

  if (attendedCount > 0) {
    const pts = Math.min(30, attendedCount * 15);
    score += pts;
    factors.push({ label: `Présent à ${attendedCount} événement(s)`, points: +pts });
  } else if (acceptedCount > 0) {
    const pts = Math.min(15, acceptedCount * 10);
    score += pts;
    factors.push({ label: `Inscrit confirmé à ${acceptedCount} événement(s)`, points: +pts });
  }

  if (noShowCount > 0) {
    const pts = Math.min(15, noShowCount * 8);
    score -= pts;
    factors.push({ label: `Absence non excusée (${noShowCount})`, points: -pts });
  }

  // 4. Récence des interactions (+15 pts max)
  if (contact.lastContactedAt) {
    const daysSince = Math.floor((Date.now() - new Date(contact.lastContactedAt).getTime()) / 86_400_000);
    if (daysSince <= 7) {
      score += 15;
      factors.push({ label: "Interaction récente (< 7 jours)", points: +15 });
    } else if (daysSince <= 30) {
      score += 8;
      factors.push({ label: "Interaction le mois dernier", points: +8 });
    } else if (daysSince > 90) {
      score -= 10;
      factors.push({ label: "Inactif depuis plus de 3 mois", points: -10 });
    }
  }

  // 5. Normalisation 0 - 100
  const normalized = Math.max(0, Math.min(100, score));
  const tier: "HOT" | "WARM" | "COLD" = normalized >= 65 ? "HOT" : normalized >= 35 ? "WARM" : "COLD";

  return { score: normalized, tier, factors };
}
