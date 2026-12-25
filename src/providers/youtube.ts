/** YouTube, which yt-dlp also searches. */

import type { YtDlpClient } from "../core/ytdlp.ts";
import type { Provider } from "./provider.ts";
import { type YtDlpMetadata, ytDlpSite } from "./utils/ytdlp-site.ts";

export function youtube(ytdlp: YtDlpClient): Provider<YtDlpMetadata> {
  const site = ytDlpSite(ytdlp);
  return {
    name: "youtube",
    owns: (target) => /^https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\//.test(target),
    searchFilms: async (title, limit) => (await site.listClips(`ytsearch${limit}:${title}`)).clips,
    listClips: site.listClips,
    getMetadata: site.getMetadata,
    getSubtitles: site.getSubtitles,
    download: site.download,
  };
}
