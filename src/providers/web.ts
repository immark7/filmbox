/** Every site yt-dlp knows that has no provider of its own. */

import type { YtDlpClient } from "../core/ytdlp.ts";
import type { Provider } from "./provider.ts";
import { type YtDlpMetadata, ytDlpSite } from "./utils/ytdlp-site.ts";

export function web(ytdlp: YtDlpClient): Provider<YtDlpMetadata> {
  const site = ytDlpSite(ytdlp);
  return {
    name: "web",
    owns: () => true,
    listClips: site.listClips,
    getMetadata: site.getMetadata,
    getSubtitles: site.getSubtitles,
    download: site.download,
  };
}
