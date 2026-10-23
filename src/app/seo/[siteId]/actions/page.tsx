import type { Metadata } from "next";
import { ActionsScreen } from "@/components/seo/actions/actions-screen";
import { actionsTabFromParam } from "@/components/seo/actions/actions-tabs";

export const metadata: Metadata = { title: "Actions" };

export default async function SeoActionsPage({ params, searchParams }: PageProps<"/seo/[siteId]/actions">) {
  const [{ siteId }, search] = await Promise.all([params, searchParams]);
  return <ActionsScreen context={{ siteId }} initialTab={actionsTabFromParam(search.onglet)} />;
}
