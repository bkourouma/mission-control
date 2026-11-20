export const SITE_FORM_STATUS = {
  NEW: "À traiter",
  IN_PROGRESS: "En cours",
  DONE: "Traitée",
} as const;
export type SiteFormStatus = keyof typeof SITE_FORM_STATUS;
export interface SiteFormLead {
  structure: string;
  volume: string;
  need?: string;
  role: string;
  name: string;
  company: string;
  email: string;
  phone: string;
}
export interface SiteFormRequestDto {
  id: string;
  submissionId: string;
  isTest: boolean;
  status: SiteFormStatus;
  locale: string;
  lead: SiteFormLead;
  submittedAt: string;
  receivedAt: string;
  workflowId: string;
  workflowExecutionId: string;
  source: { id: string; label: string; domain: string; siteId: string };
}
export interface SiteFormInboxDto {
  mode: "real" | "test";
  requests: SiteFormRequestDto[];
  total: number;
  page: number;
  pageSize: number;
  sources: { id: string; label: string; domain: string; enabled: boolean }[];
}
