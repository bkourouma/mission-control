import type { Metadata } from "next";
import { ProfileForm } from "@/components/seo/writing/profile-form";
import { loadWritingContext } from "../writing-context";

export const metadata: Metadata = { title: "Fiche du site" };

export default async function SeoWritingSiteProfilePage({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params;
  const context = await loadWritingContext(siteId);
  return <ProfileForm context={context} />;
}
