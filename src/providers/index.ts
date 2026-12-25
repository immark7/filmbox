/** Every provider. To add a site, write its file beside this one and name it in the list below. */

import { YtDlpClient } from "../core/ytdlp.ts";
import { file } from "./file.ts";
import { kkphim } from "./kkphim.ts";
import type { Provider } from "./provider.ts";
import { web } from "./web.ts";
import { youtube } from "./youtube.ts";

/** In the order `search film` shows them: a site of whole films comes before one of clips. `options` are yt-dlp's, given
 *  after `--`. */
export function createProviders(options: string[]): Provider[] {
  const ytdlp = new YtDlpClient(options);
  return [file, kkphim(ytdlp), youtube(ytdlp), web(ytdlp)]; // `web` owns everything, so it is last
}

export function findProvider(providers: Provider[], target: string): Provider {
  return providers.find((provider) => provider.owns(target))!;
}
