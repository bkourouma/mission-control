import type { ServerSettings } from "@/lib/email/types";

/** Réglages usuels des fournisseurs IMAP/SMTP, pour préremplir le formulaire d'ajout de compte. */
export interface ImapPreset {
  id: string;
  label: string;
  imap?: ServerSettings;
  smtp?: ServerSettings;
  /** Conseil affiché sous le sélecteur (mot de passe d'application, limites…). */
  hint?: string;
  /** Le fournisseur range lui-même les messages envoyés par SMTP dans « Envoyés » : inutile d'en ajouter une copie. */
  savesSent?: boolean;
}

export const IMAP_PRESETS: ImapPreset[] = [
  {
    id: "gmail",
    savesSent: true,
    label: "Gmail (mot de passe d'application)",
    imap: { host: "imap.gmail.com", port: 993, secure: true },
    smtp: { host: "smtp.gmail.com", port: 465, secure: true },
    hint: "Activez la validation en 2 étapes, puis créez un « mot de passe d'application » sur myaccount.google.com/apppasswords. Votre mot de passe Google habituel sera refusé.",
  },
  {
    id: "outlook",
    savesSent: true,
    label: "Outlook / Hotmail / Microsoft 365",
    imap: { host: "outlook.office365.com", port: 993, secure: true },
    smtp: { host: "smtp.office365.com", port: 587, secure: false },
    hint: "Microsoft désactive de plus en plus l'accès par mot de passe (OAuth exigé) : la connexion peut être refusée selon le compte.",
  },
  {
    id: "yahoo",
    savesSent: true,
    label: "Yahoo Mail",
    imap: { host: "imap.mail.yahoo.com", port: 993, secure: true },
    smtp: { host: "smtp.mail.yahoo.com", port: 465, secure: true },
    hint: "Créez un mot de passe d'application dans la sécurité de votre compte Yahoo.",
  },
  {
    id: "icloud",
    label: "iCloud Mail",
    imap: { host: "imap.mail.me.com", port: 993, secure: true },
    smtp: { host: "smtp.mail.me.com", port: 587, secure: false },
    hint: "Utilisez un mot de passe spécifique à l'app (appleid.apple.com).",
  },
  {
    id: "zoho",
    label: "Zoho Mail",
    imap: { host: "imap.zoho.com", port: 993, secure: true },
    smtp: { host: "smtp.zoho.com", port: 465, secure: true },
  },
  {
    id: "infomaniak",
    label: "Infomaniak",
    imap: { host: "mail.infomaniak.com", port: 993, secure: true },
    smtp: { host: "mail.infomaniak.com", port: 465, secure: true },
  },
  {
    id: "custom",
    label: "Autre (serveur d'entreprise, hébergeur…)",
    hint: "Les réglages IMAP/SMTP figurent dans l'aide de votre hébergeur. En général : port 993 avec SSL/TLS pour l'IMAP, 465 (SSL/TLS) ou 587 (STARTTLS) pour le SMTP.",
  },
];
