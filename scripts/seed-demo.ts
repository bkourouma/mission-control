import "dotenv/config";
import type { Prisma } from "@/generated/prisma/client";
import { encryptJson } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { ACCOUNT_COLORS, readSettings } from "@/lib/email/accounts";
import { sanitizeEmailHtml } from "@/lib/email/html";
import { emailFieldsFor } from "@/lib/email/sync";
import type { AccountSecrets, AccountSettings, NormalizedMessage } from "@/lib/email/types";

/**
 * Jeu de données de démonstration pour découvrir l'interface sans brancher de vrai compte.
 *   npm run db:seed     → crée 3 faux comptes, ~20 emails (passés par le vrai analyseur), tâches, projets, WhatsApp
 *   npm run db:unseed   → supprime UNIQUEMENT ces données de démo (vrais comptes intacts)
 * Les faux comptes n'ouvrent aucune connexion réseau ; leurs actions (lu, archiver…) restent locales.
 */

const DEMO_TAG = " (démo)";
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

async function clear() {
  const accounts = await prisma.account.findMany();
  const demoIds = accounts.filter((a) => readSettings(a).demo).map((a) => a.id);
  const [acc, tasks, wa, , proj] = await prisma.$transaction([
    prisma.account.deleteMany({ where: { id: { in: demoIds } } }), // les emails partent avec (cascade)
    prisma.openClawTask.deleteMany({ where: { externalId: { startsWith: "demo-" } } }),
    prisma.whatsAppMessage.deleteMany({ where: { externalId: { startsWith: "demo-" } } }),
    prisma.systemHeartbeat.deleteMany({ where: { source: "demo" } }),
    prisma.project.deleteMany({ where: { name: { endsWith: DEMO_TAG } } }),
  ]);
  console.log(`Démo supprimée : ${acc.count} compte(s), ${tasks.count} tâche(s), ${wa.count} message(s) WhatsApp, ${proj.count} projet(s).`);
}

type Seed = Pick<NormalizedMessage, "fromAddress" | "subject" | "bodyText"> &
  Partial<Omit<NormalizedMessage, "fromAddress" | "subject" | "bodyText" | "bodyHtml">> & { bodyHtml?: string } & { ago: number; workflow?: "NEEDS_ACTION" | "WAITING" };

const EMAILS: Record<"pro" | "perso" | "ent", Seed[]> = {
  pro: [
    {
      ago: 6, fromName: "Awa Diallo", fromAddress: "awa.diallo@client-export.com",
      subject: "URGENT : validation du devis avant demain midi",
      bodyText: "Bonjour,\n\nLe client attend notre retour sur le devis 2026-118 avant demain midi, sinon la commande part chez un concurrent. Peux-tu valider les quantités et me confirmer ?\n\nMerci d'avance,\nAwa",
    },
    {
      ago: 34, fromName: "Google", fromAddress: "no-reply@accounts.google.com", isBulk: true, labels: ["CATEGORY_UPDATES"],
      subject: "Alerte de sécurité : nouvelle connexion sur votre compte",
      bodyText: "Une nouvelle connexion à votre compte Google a été détectée depuis un appareil Windows à Conakry. Si c'était vous, vous n'avez rien à faire.",
    },
    {
      ago: 95, fromName: "Mamadou Bah", fromAddress: "mamadou@studio-bah.com", workflow: "NEEDS_ACTION", isStarred: true,
      subject: "Re: Maquettes de la boutique",
      bodyText: "Salut Baba,\n\nJ'ai intégré tes retours sur la page d'accueil. Il reste à choisir la photo principale, tu peux me dire laquelle tu préfères ?\n\nLe 3 mars, Baba a écrit :\n> Les couleurs sont top.",
    },
    {
      ago: 180, fromName: "Stripe", fromAddress: "billing@stripe.com", isBulk: true,
      subject: "Échec du paiement de votre abonnement",
      bodyText: "Nous n'avons pas pu prélever le paiement de 29,00 € pour votre abonnement. Merci de mettre à jour votre moyen de paiement avant vendredi pour éviter une suspension.",
      bodyHtml: `<table width="100%" cellpadding="0" cellspacing="0" style="font-family:Arial,sans-serif"><tr><td style="background:#635bff;color:#fff;padding:18px 24px;font-size:20px;font-weight:bold">Stripe</td></tr>
        <tr><td style="padding:24px;color:#32325d"><h2 style="margin:0 0 12px">Échec du paiement</h2>
        <p>Nous n'avons pas pu prélever <b>29,00 €</b> pour votre abonnement <i>Pro</i>.</p>
        <p>Merci de mettre à jour votre moyen de paiement <b>avant vendredi</b> pour éviter une suspension.</p>
        <p style="margin:24px 0"><a href="https://dashboard.stripe.com/settings/billing" style="background:#635bff;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">Mettre à jour le paiement</a></p>
        <img src="https://pixel.exemple.invalid/open.gif" width="1" height="1" alt="">
        <p style="color:#8898aa;font-size:12px">Vous recevez ce message car vous avez un compte Stripe.</p></td></tr></table>`,
    },
    {
      ago: 300, fromName: "Fatoumata Camara", fromAddress: "fatou.camara@gmail.com", isRead: true, workflow: "WAITING",
      subject: "Devis pagnes wax - mariage de juin",
      bodyText: "Bonjour, je vous ai envoyé la liste des tissus souhaités. J'attends votre proposition de prix pour 12 complets.",
    },
    {
      ago: 1500, fromName: "Newsletter IA Pratique", fromAddress: "newsletter@ia-pratique.fr", isBulk: true, isRead: true, labels: ["CATEGORY_PROMOTIONS"],
      subject: "🔥 Dernière chance : -50% sur la formation ChatGPT",
      bodyText: "Profitez de notre offre exceptionnelle jusqu'à ce soir minuit seulement ! Cliquez ici pour en profiter.",
    },
  ],
  perso: [
    {
      ago: 22, fromName: "Ibrahima", fromAddress: "ibrahima.sow@outlook.com",
      subject: "Tu es dispo samedi ?",
      bodyText: "Salut ! On organise le repas de famille samedi midi chez tante Kadi. Tu peux venir ?\n\nIbra",
    },
    {
      ago: 130, fromName: "Orange Guinée", fromAddress: "factures@orange-guinee.com", isBulk: true,
      subject: "Votre facture du mois est disponible",
      bodyText: "Votre facture de mars d'un montant de 150 000 GNF est disponible dans votre espace client.",
      bodyHtml: `<div style="font-family:Georgia,serif;max-width:560px;color:#222"><h2 style="color:#ff7900;margin:0 0 8px">Votre facture est disponible</h2>
        <p>Bonjour,</p><p>Votre facture de <b>mars</b> est prête :</p>
        <table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;border-color:#ddd;width:100%"><tr><th align="left">Détail</th><th align="right">Montant</th></tr>
        <tr><td>Forfait mobile</td><td align="right">120 000 GNF</td></tr><tr><td>Data supplémentaire</td><td align="right">30 000 GNF</td></tr>
        <tr><td><b>Total</b></td><td align="right"><b>150 000 GNF</b></td></tr></table>
        <p><a href="https://espace-client.exemple.invalid/factures">Consulter dans mon espace client</a></p></div>`,
    },
    {
      ago: 640, fromName: "Amazon", fromAddress: "ship-confirm@amazon.fr", isBulk: true, isRead: true,
      subject: "Votre colis a été expédié",
      bodyText: "Bonne nouvelle ! Votre commande a été expédiée et arrivera d'ici 5 jours.",
    },
    {
      ago: 2900, fromName: "LinkedIn", fromAddress: "notifications-noreply@linkedin.com", isBulk: true, isRead: true, labels: ["CATEGORY_SOCIAL"],
      subject: "3 personnes ont consulté votre profil",
      bodyText: "Découvrez qui a consulté votre profil cette semaine.",
    },
  ],
  ent: [
    {
      ago: 12, fromName: "Monitoring VPS", fromAddress: "alerts@monitoring.vps-hosting.io", isBulk: true,
      subject: "Incident : le serveur prod-01 est indisponible",
      bodyText: "Le serveur prod-01 ne répond plus depuis 3 minutes (HTTP timeout). Une intervention est nécessaire.",
    },
    {
      ago: 55, fromName: "Direction", fromAddress: "direction@mon-entreprise.gn", isStarred: true,
      subject: "Réunion déplacée à 15h en salle B",
      bodyText: "Bonjour à tous,\n\nLa réunion de pilotage de cet après-midi est déplacée à 15h en salle B. Merci de confirmer votre présence.\n\nCordialement,\nLa direction",
    },
    {
      ago: 260, fromName: "Comptabilité", fromAddress: "compta@mon-entreprise.gn", workflow: "NEEDS_ACTION",
      subject: "Justificatifs de dépenses - dernier rappel",
      bodyText: "Bonjour,\n\nIl nous manque encore trois justificatifs pour clôturer le mois. Date limite : vendredi. Pouvez-vous les envoyer dès que possible ?",
    },
    {
      ago: 1100, fromName: "Sékou Traoré", fromAddress: "sekou.traore@partenaire.org", isRead: true,
      subject: "Compte rendu de la visite",
      bodyText: "Voici le compte rendu de notre visite de mardi. Les points à retenir sont en page 2. N'hésite pas si tu as des questions.",
    },
    {
      ago: 1800, fromName: "OVH", fromAddress: "no-reply@ovh.com", isBulk: true, isRead: true,
      subject: "Renouvellement de votre nom de domaine",
      bodyText: "Votre domaine mon-entreprise.gn expire dans 30 jours. Renouvelez-le pour éviter toute interruption de service.",
    },
  ],
};

async function seed() {
  await clear();

  const accountDefs = [
    { key: "pro", label: "Gmail Pro", email: "pro@demo.invalid", provider: "GMAIL" as const },
    { key: "perso", label: "Gmail Perso", email: "perso@demo.invalid", provider: "GMAIL" as const },
    { key: "ent", label: "IMAP Entreprise", email: "moi@entreprise-demo.invalid", provider: "IMAP" as const },
  ];

  for (const [i, def] of accountDefs.entries()) {
    const settings: AccountSettings = { demo: true };
    const secrets: AccountSecrets = def.provider === "GMAIL" ? { kind: "GMAIL", refreshToken: "demo" } : { kind: "IMAP", password: "demo" };
    const account = await prisma.account.create({
      data: {
        label: def.label,
        email: def.email,
        provider: def.provider,
        color: ACCOUNT_COLORS[i % ACCOUNT_COLORS.length],
        settings: settings as unknown as Prisma.InputJsonValue,
        credentialsEnc: encryptJson(secrets),
        lastSyncAt: new Date(),
      },
    });

    let unread = 0;
    for (const [n, e] of EMAILS[def.key as keyof typeof EMAILS].entries()) {
      const msg: NormalizedMessage = {
        remoteId: `demo-${def.key}-${n}`,
        folder: "INBOX",
        to: [def.email],
        snippet: e.bodyText.replace(/\s+/g, " ").slice(0, 160),
        hasAttachments: n % 4 === 1,
        labels: [],
        attachments: [],
        isRead: false,
        isStarred: false,
        isBulk: false,
        ...e,
        bodyHtml: sanitizeEmailHtml(e.bodyHtml),
        receivedAt: minutesAgo(e.ago),
      };
      if (!msg.isRead) unread++;
      if (msg.hasAttachments && !msg.attachments.length) {
        msg.attachments = [{ id: "demo", filename: n % 2 ? "devis-2026-118.pdf" : "maquette-accueil.png", mimeType: n % 2 ? "application/pdf" : "image/png", size: 184_320 }];
      }
      await prisma.email.create({
        data: { accountId: account.id, folder: "INBOX", remoteId: msg.remoteId, workflow: e.workflow ?? "NONE", ...emailFieldsFor(msg, account) },
      });
    }
    await prisma.account.update({ where: { id: account.id }, data: { unreadCount: unread } });
  }

  await prisma.systemHeartbeat.create({
    data: { source: "demo", status: "BUSY", cpuPercent: 46, memPercent: 62, diskPercent: 71, message: "2 tâches en cours" },
  });

  const tasks = [
    { id: "demo-1", name: "Sauvegarde base de données", kind: "cron", status: "SUCCESS" as const, ago: 25, dur: 48_000, msg: "Dump 212 Mo envoyé vers le stockage distant" },
    { id: "demo-2", name: "Génération rapport hebdo", kind: "agent", status: "RUNNING" as const, ago: 3, msg: "Analyse des ventes en cours (étape 2/4)" },
    { id: "demo-3", name: "Relance clients impayés", kind: "agent", status: "ERROR" as const, ago: 70, dur: 9_000, msg: "API de messagerie : 429 Too Many Requests", exitCode: 1 },
    { id: "demo-4", name: "Renouvellement certificat SSL", kind: "cron", status: "SUCCESS" as const, ago: 240, dur: 5_000, msg: "Certificat renouvelé (expire dans 89 jours)" },
    { id: "demo-5", name: "Synchronisation catalogue produits", kind: "script", status: "QUEUED" as const, ago: 1, msg: "En attente d'un créneau" },
    { id: "demo-6", name: "Nettoyage des logs", kind: "cron", status: "SUCCESS" as const, ago: 600, dur: 2_000, msg: "1,4 Go libérés" },
  ];
  for (const t of tasks) {
    await prisma.openClawTask.create({
      data: {
        externalId: t.id, name: t.name, kind: t.kind, status: t.status, message: t.msg, exitCode: t.exitCode, durationMs: t.dur,
        startedAt: t.status === "QUEUED" ? undefined : minutesAgo(t.ago),
        finishedAt: t.status === "SUCCESS" || t.status === "ERROR" ? minutesAgo(t.ago - (t.dur ?? 0) / 60_000) : undefined,
        createdAt: minutesAgo(t.ago),
      },
    });
  }

  const wa = [
    { id: "demo-w1", contact: "Assistant OpenClaw", body: "⚠️ Relance clients impayés : échec (429). Nouvelle tentative dans 30 min.", isAlert: true, ago: 68 },
    { id: "demo-w2", contact: "Assistant OpenClaw", body: "✅ Sauvegarde terminée : 212 Mo.", isAlert: true, ago: 24 },
    { id: "demo-w3", contact: "Fatoumata Camara", body: "Bonjour, avez-vous reçu ma liste de tissus ?", isAlert: false, ago: 140 },
    { id: "demo-w4", contact: "Mamadou (Studio Bah)", body: "Je t'envoie les maquettes ce soir 👍", isAlert: false, ago: 320 },
  ];
  for (const m of wa) {
    await prisma.whatsAppMessage.create({
      data: { externalId: m.id, contact: m.contact, body: m.body, isAlert: m.isAlert, receivedAt: minutesAgo(m.ago), direction: "INBOUND" },
    });
  }

  const inDays = (n: number) => {
    const d = new Date();
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + n)); // échéances = jours calendaires (minuit UTC)
  };
  const devisMail = await prisma.email.findFirst({ where: { remoteId: "demo-pro-0" }, select: { id: true } });

  type Card = { title: string; status: "TODO" | "DOING" | "BLOCKED" | "DONE"; description?: string; priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT"; blocker?: string; due?: number; email?: boolean };
  const projects: { name: string; color: string; description: string; cards: Card[] }[] = [
    {
      name: `Lancement boutique en ligne${DEMO_TAG}`, color: "#6366f1", description: "Site + paiement mobile + catalogue wax",
      cards: [
        { title: "Maquettes validées", status: "DONE", description: "Page d'accueil, fiche produit, panier." },
        { title: "Photos des nouveaux pagnes", status: "DONE" },
        { title: "Catalogue produits en ligne", status: "DOING", priority: "HIGH", due: 3, description: "Importer les 40 références avec prix en GNF." },
        { title: "Valider le devis 2026-118", status: "DOING", priority: "URGENT", due: 1, email: true, description: "Le client attend notre retour avant demain midi." },
        { title: "Paiement Orange Money", status: "BLOCKED", priority: "HIGH", blocker: "En attente de l'accès API de l'opérateur", due: -2 },
        { title: "Rédiger les conditions de livraison", status: "TODO", due: 7 },
        { title: "Campagne de lancement", status: "TODO", priority: "NORMAL", due: 14 },
      ],
    },
    {
      name: `Automatisation OpenClaw${DEMO_TAG}`, color: "#22c55e", description: "Tâches planifiées sur le VPS",
      cards: [
        { title: "Sauvegardes quotidiennes", status: "DONE" },
        { title: "Relances clients automatiques", status: "DOING", priority: "HIGH", description: "Corriger l'erreur 429 de l'API de messagerie (limiter le débit)." },
        { title: "Rapport hebdomadaire", status: "TODO", due: 5 },
        { title: "Alerte WhatsApp sur email urgent", status: "TODO", priority: "NORMAL" },
      ],
    },
    {
      name: `Formation IA MasterClass${DEMO_TAG}`, color: "#f59e0b", description: "Session de juin",
      cards: [
        { title: "Programme finalisé", status: "DONE" },
        { title: "Supports de cours", status: "DONE" },
        { title: "Ouverture des inscriptions", status: "DOING", due: 2 },
      ],
    },
  ];
  for (const p of projects) {
    const total = p.cards.length;
    const done = p.cards.filter((c) => c.status === "DONE").length;
    const rank: Record<string, number> = {};
    await prisma.project.create({
      data: {
        name: p.name, color: p.color, description: p.description, progress: Math.round((done / total) * 100),
        milestones: {
          create: p.cards.map((c) => ({
            title: c.title, status: c.status, description: c.description, priority: c.priority ?? "NORMAL", blocker: c.blocker,
            dueDate: c.due === undefined ? undefined : inDays(c.due),
            emailId: c.email ? devisMail?.id : undefined,
            position: (rank[c.status] = (rank[c.status] ?? -1) + 1),
          })),
        },
      },
    });
  }

  console.log("Démo créée : 3 comptes, 15 emails, 6 tâches OpenClaw, 4 messages WhatsApp, 3 projets Kanban. Supprimer : npm run db:unseed");
}

const run = process.argv.includes("--clear") ? clear : seed;
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
