import { fold, normalizeWhitespace, truncate } from "@/lib/email/text";
import type { Priority } from "@/lib/email/types";

/**
 * Analyse d'un email : score d'urgence (0-100), priorité, raisons lisibles et résumé sur une ligne.
 *
 * Volontairement HEURISTIQUE et local : gratuit, instantané, rien ne quitte ta machine. Tout passe par
 * l'interface `EmailAnalyzer` : pour brancher un LLM plus tard (Claude, par ex.), il suffit d'écrire un
 * autre analyseur qui respecte la même signature — ni la synchro ni l'interface ne changent.
 */

export interface AnalysisInput {
  subject: string;
  fromName?: string;
  fromAddress: string;
  to: string[];
  bodyText: string;
  snippet: string;
  labels: string[];
  isBulk: boolean;
  isStarred: boolean;
  /** Adresse du compte qui reçoit le message (pour savoir s'il t'est adressé directement). */
  accountEmail: string;
}

export interface Analysis {
  priority: Priority;
  score: number;
  reasons: string[];
  summary: string;
}

export interface AnalyzerOptions {
  /** Expéditeurs (`a@b.com`) ou domaines (`@b.com`) prioritaires, en minuscules. */
  vipSenders?: string[];
}

export type EmailAnalyzer = (input: AnalysisInput, options?: AnalyzerOptions) => Analysis;

// ── Familles de mots-clés (appliquées sur du texte « foldé » : sans accents, minuscules) ──

interface Signal {
  key: string;
  reason: string;
  /** Points si le motif est dans l'objet / seulement dans le corps. */
  subjectPoints: number;
  bodyPoints: number;
  /** Une alerte automatique légitime (sécurité, paiement, incident) n'est pas du « bruit ». */
  actionable?: boolean;
  pattern: RegExp;
}

const SIGNALS: Signal[] = [
  {
    key: "urgent",
    reason: "Formulation d'urgence",
    subjectPoints: 40,
    bodyPoints: 20,
    pattern:
      /\b(urgent(e|es|s)?|urgence|asap|immediate(ment)?|critique|critical|action (requise|required|needed)|dernier (rappel|avis|delai)|final (notice|reminder)|mise en demeure|des que possible|as soon as possible|sans delai|time.?sensitive)\b/,
  },
  {
    key: "deadline",
    reason: "Échéance mentionnée",
    subjectPoints: 25,
    bodyPoints: 10,
    pattern:
      /\b(echeance|deadline|date limite|expire(s|nt)?|expiration|avant (demain|ce soir|midi|la fin de la journee|le \d{1,2})|aujourd'hui|ce soir|demain|due (today|tomorrow|by)|by (eod|end of day|tomorrow|tonight))\b/,
  },
  {
    key: "security",
    reason: "Alerte de sécurité",
    subjectPoints: 35,
    bodyPoints: 15,
    actionable: true,
    pattern:
      /\b(alerte de securite|security alert|connexion (inhabituelle|suspecte)|activite suspecte|suspicious (activity|sign.?in|login)|nouvelle connexion|new sign.?in|compte (bloque|suspendu|compromis)|account (locked|suspended|compromised)|mot de passe.{0,20}(modifie|reinitialis|change)|password.{0,20}(changed|reset))\b/,
  },
  {
    key: "payment",
    reason: "Problème de paiement / facture",
    subjectPoints: 35,
    bodyPoints: 15,
    actionable: true,
    pattern:
      /\b(facture.{0,25}(impayee|en retard|echue)|impaye(e|s)?|payment (failed|declined|overdue)|paiement (refuse|echoue|rejete|en retard)|echec (du |de votre )?paiement|overdue invoice|relance (de )?(paiement|facture)|carte (expiree|refusee)|abonnement.{0,20}(suspendu|expire))\b/,
  },
  {
    key: "incident",
    reason: "Incident / erreur technique",
    subjectPoints: 30,
    bodyPoints: 12,
    actionable: true,
    pattern:
      /\b((serveur|server|site|service|application|api|cron|backup|sauvegarde)\b.{0,25}\b(down|hs|indisponible|en panne|failed|echoue|erreur|error|unreachable)|incident|outage|panne|deployment failed|build failed|disk (full|space)|espace disque)\b/,
  },
  {
    key: "request",
    reason: "Demande de réponse ou de validation",
    subjectPoints: 12,
    bodyPoints: 10,
    pattern:
      /\b(peux|pouvez|pourrais|pourriez)[- ](tu|vous)\b|\bmerci de (me |nous )?(confirmer|repondre|revenir|valider|verifier|envoyer|transmettre)|\b(could|can|would) you\b|\bplease (confirm|reply|review|send|let me know|approve)|\bj'?attends (ta|votre|de)\b|\bhave you (seen|had a chance)\b|\bn'?oublie(z)? pas\b/,
  },
];

// Adresses clairement automatiques. On évite `contact@`, `support@`, `info@` : ce sont souvent de vraies personnes.
const BULK_SENDER =
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?|newsletter|mailer[-_.]?daemon|bounces?|marketing|news)([+-][^@]*)?@|@(news|newsletter|notify|notifications?|mg|em|e)\./;
const BULK_LABELS = ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_FORUMS", "SPAM"];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function priorityFromScore(score: number): Priority {
  if (score >= 70) return "URGENT";
  if (score >= 45) return "HIGH";
  if (score >= 15) return "NORMAL";
  return "LOW";
}

function isVip(address: string, vips: string[]): boolean {
  const addr = address.toLowerCase();
  return vips.some((v) => (v.startsWith("@") ? addr.endsWith(v) : addr === v));
}

export const analyzeEmail: EmailAnalyzer = (input, options = {}) => {
  const subject = fold(input.subject);
  const body = fold(input.bodyText.slice(0, 6000) || input.snippet);
  const sender = input.fromAddress.toLowerCase();
  const reasons: string[] = [];

  const bulk =
    input.isBulk ||
    BULK_SENDER.test(sender) ||
    input.labels.some((l) => BULK_LABELS.includes(l));

  // 1) Signaux de contenu : un motif compte une fois (objet > corps).
  let contentScore = 0;
  let actionable = false;
  for (const s of SIGNALS) {
    if (s.pattern.test(subject)) {
      contentScore += s.subjectPoints;
      reasons.push(s.reason);
      actionable ||= !!s.actionable;
    } else if (s.pattern.test(body)) {
      contentScore += s.bodyPoints;
      reasons.push(`${s.reason} (dans le message)`);
      actionable ||= !!s.actionable;
    }
  }
  if (/\?\s*$/.test(input.subject.trim()) && !reasons.includes("Demande de réponse ou de validation")) {
    contentScore += 8;
    reasons.push("Question dans l'objet");
  }

  // 2) Contexte de l'expéditeur.
  // Point de départ : un humain qui écrit vaut « normal » ; une newsletter vaut « faible ».
  const automated = bulk && !actionable;
  let score = automated ? 5 : 20;
  if (automated) reasons.push("Envoi automatique / newsletter");

  if (isVip(sender, options.vipSenders ?? [])) {
    score += 40;
    reasons.push("Expéditeur prioritaire (VIP)");
  }
  if (input.labels.includes("IMPORTANT")) {
    score += 20;
    reasons.push("Marqué important par Gmail");
  }
  if (input.isStarred) {
    score += 15;
    reasons.push("Favori");
  }
  const toMe = input.to.some((a) => a.toLowerCase() === input.accountEmail.toLowerCase());
  if (!automated && toMe && input.to.length <= 2) score += 5;
  if (!automated && /^(re|tr|fwd?)\s*:/i.test(input.subject.trim())) score += 5;

  score += contentScore;
  // Une newsletter ne devient jamais « urgente » parce qu'elle dit « dernière chance ».
  // Les promotions/réseaux sociaux identifiés par Gmail restent « faibles » quoi qu'ils racontent.
  if (automated) {
    const promotional = input.labels.some((l) => BULK_LABELS.includes(l));
    score = Math.min(score, promotional ? 14 : 25);
  }

  score = clamp(Math.round(score), 0, 100);

  return {
    priority: priorityFromScore(score),
    score,
    reasons,
    summary: summarize(input.subject, input.bodyText, input.snippet),
  };
};

// ── Résumé une ligne ─────────────────────────────────────────

const GREETING = /^(bonjour|bonsoir|salut|coucou|hello|hi|hey|dear|cher|chere|madame|monsieur)\b[^.!?\n]{0,60}[,!:]?$/i;
const CLOSING =
  /^(cordialement|bien cordialement|bien a vous|amicalement|bonne (journee|soiree)|regards|best regards|kind regards|sincerely|thanks|thank you|merci( d'avance| beaucoup)?)\b[\s,.!]*$/i;
const REPLY_MARKER =
  /^(le .{4,140} (a ecrit|ecrivait)\s?:?|on .{4,140} wrote:?|-{2,}\s*(original message|message d'origine|forwarded message|message transfere)|_{5,}|de\s?:|from:|envoye de mon|sent from my|-- ?$)/i;

/** Extrait la première idée utile d'un message, sans salutations, citations ni signature. */
export function summarize(subject: string, bodyText: string, snippet: string, max = 140): string {
  const kept: string[] = [];
  for (const raw of normalizeWhitespace(bodyText).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (REPLY_MARKER.test(fold(line))) break; // ce qui suit = citation ou signature
    if (line.startsWith(">")) continue;
    const f = fold(line);
    if (GREETING.test(f) || CLOSING.test(f)) continue;
    if (/^(https?:\/\/\S+|\[?https?:\/\/\S+\]?)$/.test(line)) continue;
    if (!/[\p{L}\p{N}]/u.test(line)) continue; // ligne de symboles / séparateurs
    kept.push(line);
    if (kept.join(" ").length >= max * 2) break;
  }

  let text = kept.join(" ").replace(/\s+/g, " ").trim();
  if (text.length < 8) text = normalizeWhitespace(snippet).replace(/\s+/g, " ");
  if (text.length < 8) text = subject.trim();

  // Première phrase si elle est assez informative, sinon on cumule jusqu'à la limite.
  const sentences = text.split(/(?<=[.!?…])\s+/);
  let out = sentences[0] ?? text;
  for (let i = 1; i < sentences.length && out.length < 60; i++) out += ` ${sentences[i]}`;
  return truncate(out, max);
}
