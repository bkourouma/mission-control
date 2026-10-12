import type { Metadata } from "next";
import { VideoDetail } from "@/components/youtube/video-detail";

export const metadata: Metadata = { title: "Vidéo YouTube" };

export default async function YoutubeVideoPage(props: PageProps<"/youtube/videos/[videoId]">) {
  const { videoId } = await props.params;
  return <VideoDetail videoId={videoId} />;
}
