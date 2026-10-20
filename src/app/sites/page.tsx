import { redirect } from "next/navigation";

/** L'ancien module « Sites » est devenu « SEO ». */
export default function SitesPage() {
  redirect("/seo");
}
