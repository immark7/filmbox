/** Shared by the providers of sites that give a video as an HLS stream: a playlist that names its parts, a few seconds
 *  each. */

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Span } from "../../core/clip.ts";
import { Failure } from "../../core/failure.ts";
import { cutSection, joinParts } from "../../core/ffmpeg.ts";
import { fetchText } from "../../core/http.ts";
import type { YtDlpClient } from "../../core/ytdlp.ts";
import type { Metadata } from "../provider.ts";

/** Lines of a playlist that stand for one part: its tags, then its url. */
interface Part {
  lines: string[];
  start: number;
  seconds: number;
}

export interface StreamMetadata extends Metadata {
  parts: Part[];
}

export function streamSite(ytdlp: YtDlpClient) {
  return {
    /** The video at the playlist `url`, on the clock of its own parts: an advertisement put between them takes no
     *  time. */
    async readStream(url: string, title: string): Promise<StreamMetadata> {
      const { playlist, height } = await pickPlaylist(url);
      const parts = parseParts(await fetchText(playlist), playlist);
      const last = parts.at(-1);
      if (!last) throw new Failure("clip", `the stream of ${title} is empty`);
      return { title, channel: null, duration: last.start + last.seconds, height, subtitles: [], parts };
    },

    /** Fetches only the parts that `span` touches. A stream is taken in its best quality, whatever `height` is. */
    async download({ parts }: StreamMetadata, folder: string, _height: number, span?: Span): Promise<string> {
      const wanted = span ? parts.filter((part) => overlaps(part, span)) : parts;
      const file = join(folder, "stream.m3u8");
      writeFileSync(file, toPlaylist(wanted));
      const whole = join(folder, "video.mp4");
      await joinParts(await ytdlp.downloadPlaylist(file, folder), whole);
      if (!span) return whole;
      const first = wanted[0]?.start ?? 0;
      const section = join(folder, "section.mp4");
      await cutSection(whole, section, [span[0] - first, span[1] - first]);
      return section;
    },
  };
}

/** A stream names one playlist for each quality, best first; one without qualities is the playlist itself. */
async function pickPlaylist(url: string): Promise<{ playlist: string; height: number }> {
  const [, tag = "", path] = /^(#EXT-X-STREAM-INF.*)\n(?:#.*\n)*([^#\s].*)$/m.exec(await fetchText(url)) ?? [];
  if (!path) return { playlist: url, height: 0 };
  const height = Number(/RESOLUTION=\d+x(\d+)/.exec(tag)?.[1] ?? 0);
  return { playlist: new URL(path.trim(), url).href, height };
}

/** The parts named in the text of a `playlist`. One from outside the playlist's own folder is an advertisement, unless
 *  they all are. */
export function parseParts(text: string, playlist: string): Part[] {
  const listed: { lines: string[]; url: string; seconds: number }[] = [];
  let tags: string[] = [];
  for (const line of text.split("\n").map((raw) => raw.trim())) {
    if (/^#EXT(INF|-X-(KEY|MAP|BYTERANGE|DISCONTINUITY)\b(?!-))/.test(line)) tags.push(toAbsolute(line, playlist));
    if (!line || line.startsWith("#")) continue;
    const url = new URL(line, playlist).href;
    const seconds = Number(/#EXTINF:([\d.]+)/.exec(tags.join("\n"))?.[1] ?? 0);
    listed.push({ lines: [...tags, url], url, seconds });
    tags = [];
  }
  const folder = new URL(".", playlist).href;
  const own = listed.filter((part) => part.url.startsWith(folder));
  let start = 0;
  return (own.length ? own : listed).map(({ lines, seconds }) => {
    const part = { lines, start, seconds };
    start += seconds;
    return part;
  });
}

function toAbsolute(tag: string, playlist: string): string {
  return tag.replace(/URI="([^"]+)"/, (_, uri: string) => `URI="${new URL(uri, playlist).href}"`);
}

function overlaps({ start, seconds }: Part, [from, to]: Span): boolean {
  return start < to && start + seconds > from;
}

export function toPlaylist(parts: Part[]): string {
  const longest = Math.ceil(Math.max(...parts.map((part) => part.seconds)));
  const head = ["#EXTM3U", "#EXT-X-VERSION:3", `#EXT-X-TARGETDURATION:${longest}`, "#EXT-X-PLAYLIST-TYPE:VOD"];
  return [...head, ...parts.flatMap((part) => part.lines), "#EXT-X-ENDLIST", ""].join("\n");
}
