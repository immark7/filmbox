/** `get`: one clip, or a section of it, as a file that is whole. */

import { copyFileSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Clip, Span } from "../core/clip.ts";
import { Failure, isFailure } from "../core/failure.ts";
import { measureDuration } from "../core/ffmpeg.ts";
import { foldText, type Library } from "../core/library.ts";
import { withTempFolder } from "../core/process.ts";
import { type Cue, cutCues, formatTime, parseTime, writeSubtitles } from "../core/subtitles.ts";
import { findProvider } from "../providers/index.ts";
import type { Metadata, Provider } from "../providers/provider.ts";
import { readCaptions } from "../readers/captions.ts";

const HEIGHT = 1080;
const SECTION_SLACK = 0.5; // seconds a section may fall short of what was asked
const VIDEO_SLACK = 2; // the same for a whole video, whose length a site rounds

export interface GetOptions {
  out: string;
  name?: string;
  from?: string;
  to?: string;
  lang: string;
}

/** Writes `<name>.mp4`, `<name>.json` (where it came from) and its timed text: `<name>.<lang>.vtt` when the video has a
 *  track in `lang`, else `<name>.vtt` with what the library or the site heard. */
export async function getClip(library: Library, providers: Provider[], target: string, options: GetOptions) {
  const clip = library.getClip(target);
  try {
    return await writeClip(library, providers, clip?.url ?? target, clip, options);
  } catch (error) {
    if (clip && isFailure(error, "clip")) library.dropClip(clip);
    throw error;
  }
}

async function writeClip(
  library: Library,
  providers: Provider[],
  url: string,
  clip: Clip | undefined,
  { out, name, from, to, lang }: GetOptions,
) {
  const provider = findProvider(providers, url);
  const metadata = await provider.getMetadata(url);
  const title = clip?.title ?? metadata.title ?? "video";
  const duration = metadata.duration ?? clip?.duration ?? 0;
  const span = from || to ? parseSpan(from, to, duration) : undefined;

  mkdirSync(out, { recursive: true });
  const base = name ?? toFileName(title);
  const path = join(out, base);
  await withTempFolder(out, async (folder) => {
    const file = await downloadWhole(provider, metadata, folder, duration, span);
    removeTextOf(out, base);
    if (dirname(file) === folder) renameSync(file, `${path}.mp4`);
    else copyFileSync(file, `${path}.mp4`); // the person's own file stays where it is
  });

  const track = await readCaptions(provider, metadata, { lang, written: true });
  const cues = track.length ? track : clip ? library.readCues(clip) : await readAnyCaptions(provider, metadata, lang);
  const kept = span ? cutCues(cues, span) : cues;
  if (kept.length) writeSubtitles(track.length ? `${path}.${lang}.vtt` : `${path}.vtt`, kept);
  const channel = clip?.channel ?? metadata.channel;
  const source = { url, title, channel, from: from ?? null, to: to ?? null };
  writeFileSync(`${path}.json`, `${JSON.stringify(source, null, 2)}\n`);
  return { file: `${path}.mp4` };
}

function parseSpan(from: string | undefined, to: string | undefined, duration: number): Span {
  const last = duration || Number.POSITIVE_INFINITY;
  const start = from ? parseTime(from) : 0;
  const end = Math.min(to ? parseTime(to) : last, last);
  if (end <= start)
    throw new Failure("usage", `no section from ${from ?? 0} to ${to ?? "the end"} in ${formatTime(duration)}`);
  if (end === Number.POSITIVE_INFINITY) throw new Failure("usage", "its length is unknown: give --to");
  return [start, end];
}

/** The video or its span, downloaded once more when its picture or its sound stops early. */
async function downloadWhole(
  provider: Provider,
  metadata: Metadata,
  folder: string,
  duration: number,
  span?: Span,
): Promise<string> {
  const asked = span ? span[1] - span[0] : duration;
  const least = asked - (span ? SECTION_SLACK : VIDEO_SLACK);
  let lengths = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const file = await provider.download(metadata, folder, HEIGHT, span);
    const [picture, sound] = await Promise.all([measureDuration(file, "v"), measureDuration(file, "a")]);
    const shorter = Math.min(picture, sound);
    if (shorter > 0 && shorter >= least) return file;
    lengths = `picture ${picture.toFixed(1)} s, sound ${sound.toFixed(1)} s of ${asked.toFixed(1)} s`;
    console.error(`not whole: ${lengths}`);
  }
  throw new Failure("clip", `it arrives incomplete: ${lengths}`);
}

async function readAnyCaptions(provider: Provider, metadata: Metadata, lang: string): Promise<Cue[]> {
  const cues = await readCaptions(provider, metadata, { lang });
  return cues.length ? cues : readCaptions(provider, metadata, {});
}

/** Removes the text and shots of an older video of this name, so that they are not taken for this one's. */
function removeTextOf(folder: string, base: string): void {
  for (const file of readdirSync(folder))
    if (
      file.startsWith(`${base}.`) &&
      /^\.([\w-]+\.)?vtt$|^\.shots\.txt$|^\.sheet-\d+\.jpg$/.test(file.slice(base.length))
    )
      rmSync(join(folder, file));
}

function toFileName(title: string): string {
  const name = foldText(title).replace(/[^a-z0-9]+/g, "-");
  return name.slice(0, 60).replace(/^-+|-+$/g, "") || "video";
}
