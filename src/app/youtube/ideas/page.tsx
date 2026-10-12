import type { Metadata } from "next";
import { IdeasView } from "@/components/youtube/ideas-view";

export const metadata: Metadata = { title: "Idées de vidéos" };

export default function YoutubeIdeasPage() {
  return <IdeasView />;
}
