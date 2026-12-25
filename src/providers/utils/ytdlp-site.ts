/** Shared by the providers of sites that yt-dlp knows: every function but the search. */

import { join } from "node:path";
import type { ListedClip, Span } from "../../core/clip.ts";
import { Failure, isFailure } from "../../core/failure.ts";
import { cutSection } from "../../core/ffmpeg.ts";
import type { YtDlpClient, YtDlpInfo } from "../../core/ytdlp.ts";
import { type Listing, type Metadata, notOneVideo, type Track } from "../provider.ts";

const STREAM_OVER = 5 * 60; // a longer video is streamed for its section; a shorter one is faster fetched whole, then cut

export interface YtDlpMetadata extends Metadata {
  info: YtDlpInfo;
}

export function ytDlpSite(ytdlp: YtDlpClient) {
  return {
    async listClips(target: string): Promise<Listing> {
      const info = await ytdlp.list(target).catch((error: unknown) => {
        // there is no next clip to take
        throw isFailure(error, "clip") ? new Failure("usage", error.message, `check the source: ${target}`) : error;
      });
      if (!info.entries) return { clips: [toClip(info)], growing: false };
      const videos = flatten(info.entries).filter((entry) => entry.url || entry.webpage_url);
      return { clips: videos.map(toClip), growing: !info.extractor?.endsWith(":search") };
    },

    async getMetadata(url: string): Promise<YtDlpMetadata> {
      const info = await ytdlp.getVideoInfo(url);
      if (info.entries) throw notOneVideo(url);
      return {
        title: info.title ?? null,
        channel: info.channel ?? info.uploader ?? null,
        duration: info.duration ?? null,
        height: Math.max(0, ...(info.formats ?? []).map((format) => format.height ?? 0)),
        subtitles: listTracks(info),
        info,
      };
    },

    getSubtitles({ info }: YtDlpMetadata, { lang, automatic }: Track) {
      return ytdlp.readTrack(info, automatic ? "automatic_captions" : "subtitles", lang);
    },

    async download({ info, duration }: YtDlpMetadata, folder: string, height: number, span?: Span): Promise<string> {
      if (!span || !duration || duration > STREAM_OVER) return ytdlp.download(info, folder, height, span);
      const section = join(folder, "section.mp4");
      await cutSection(await ytdlp.download(info, folder, height), section, span);
      return section;
    },
  };
}

/** The tracks that came with a video, then what the site heard, only in the language that is spoken: the others are
 *  translated from it by machine. */
function listTracks(info: YtDlpInfo): Track[] {
  const written = Object.keys(info.subtitles ?? {}).filter((lang) => lang !== "live_chat");
  const heard = info.automatic_captions ?? {};
  const spoken = Object.keys(heard).find((lang) => lang.endsWith("-orig")) ?? info.language ?? "";
  return [
    ...written.sort().map((lang) => ({ lang, automatic: false })),
    ...(heard[spoken] ? [{ lang: spoken, automatic: true }] : []),
  ];
}

/** A YouTube id as it is, any other site's with the site before it. */
function toClip(info: YtDlpInfo): ListedClip {
  const site = (info.extractor_key ?? info.ie_key ?? "web").toLowerCase();
  return {
    id: (site === "youtube" ? info.id : `${site}-${info.id}`).replace(/[^\p{L}\p{N}_-]+/gu, "-"),
    url: info.webpage_url ?? info.url ?? "",
    title: info.title ?? "",
    channel: info.channel ?? info.uploader ?? info.playlist_channel ?? null,
    duration: info.duration ?? null,
  };
}

/** A channel's own page lists its tabs, each a list of videos. */
function flatten(entries: (YtDlpInfo | null)[]): YtDlpInfo[] {
  return entries.flatMap((entry) => (entry?.entries ? flatten(entry.entries) : entry ? [entry] : []));
}
