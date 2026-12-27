/** `get`: one clip, or a section of it, as a file that is whole. */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import sharp from "sharp";
import type { Clip, Span } from "../core/clip.ts";
import { Failure, isFailure } from "../core/failure.ts";
import { cutSection, measureDuration, readFrame } from "../core/ffmpeg.ts";
import { foldText, type Library } from "../core/library.ts";
import { createLogoFilter } from "../core/logo.ts";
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
  /** False with `--no-logo`: the logos of a film on this machine are filled. */
  logo: boolean;
}

/** Writes `<name>.mp4`, `<name>.json` (where it came from) and its timed text: `<name>.<lang>.vtt` when the video has a
 *  track in `lang`, else `<name>.vtt` with what the library or the site heard. Without logos, `<name>.logo.jpg` shows
 *  the picture before and after. */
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
  { out, name, from, to, lang, logo }: GetOptions,
) {
  if (!logo && !existsSync(url))
    throw new Failure("usage", "--no-logo needs the whole film", "get the film, then the section of its file");
  const provider = findProvider(providers, url);
  const metadata = await provider.getMetadata(url);
  const title = clip?.title ?? metadata.title ?? "video";
  const base = name ?? toFileName(title);
  if (isBeside(url, out, base))
    throw new Failure("usage", `${base} is the name of the film itself in ${out}`, "give another --name or --out");
  const duration = metadata.duration ?? clip?.duration ?? 0;
  const span = from || to ? parseSpan(from, to, duration) : undefined;
  const filter = logo ? undefined : await createLogoFilter(url);

  mkdirSync(out, { recursive: true });
  const path = join(out, base);
  await withTempFolder(out, async (folder) => {
    const file = await fetchWhole(duration, span, async () => {
      if (!filter) return provider.download(metadata, folder, HEIGHT, span);
      const section = join(folder, "section.mp4");
      await cutSection(url, section, span ?? [0, duration], filter);
      return section;
    });
    removeTextOf(out, base);
    if (dirname(file) === folder) renameSync(file, `${path}.mp4`);
    else copyFileSync(file, `${path}.mp4`); // the person's own file stays where it is
    if (filter) await drawComparison(url, `${path}.mp4`, span ?? [0, duration], `${path}.logo.jpg`);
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

/** Whether files named `base` in `out` would take the place of the film at `url`, or of the text that goes with it. */
function isBeside(url: string, out: string, base: string): boolean {
  if (!existsSync(url) || !existsSync(out)) return false;
  // some disks do not tell Film.mp4 from film.mp4
  const same = basename(url, extname(url)).toLowerCase() === base.toLowerCase();
  return same && realpathSync(dirname(url)) === realpathSync(out);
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

/** The video or its span, fetched once more when its picture or its sound stops early. */
async function fetchWhole(duration: number, span: Span | undefined, fetchFile: () => Promise<string>): Promise<string> {
  const asked = span ? span[1] - span[0] : duration;
  const least = asked - (span ? SECTION_SLACK : VIDEO_SLACK);
  let lengths = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const file = await fetchFile();
    const [picture, sound] = await Promise.all([measureDuration(file, "v"), measureDuration(file, "a")]);
    const shorter = Math.min(picture, sound);
    if (shorter > 0 && shorter >= least) return file;
    lengths = `picture ${picture.toFixed(1)} s, sound ${sound.toFixed(1)} s of ${asked.toFixed(1)} s`;
    console.error(`not whole: ${lengths}`);
  }
  throw new Failure("clip", `it arrives incomplete: ${lengths}`);
}

/** Four moments of a section, with its logos on the left and without them on the right. */
async function drawComparison(film: string, section: string, [start, end]: Span, out: string): Promise<void> {
  const [width, height] = [800, 450];
  const parts = await Promise.all(
    [0, 1, 2, 3].flatMap((row) => {
      const time = ((end - start) * (row + 0.5)) / 4;
      return [readFrame(film, start + time, "null"), readFrame(section, time, "null")].map(async (frame, column) => ({
        input: await sharp(await frame)
          .resize(width, height, { fit: "contain" })
          .toBuffer(),
        left: column * width,
        top: row * height,
      }));
    }),
  );
  await sharp({ create: { width: 2 * width, height: 4 * height, channels: 3, background: "black" } })
    .composite(parts)
    .jpeg({ quality: 85 })
    .toFile(out);
}

async function readAnyCaptions(provider: Provider, metadata: Metadata, lang: string): Promise<Cue[]> {
  const cues = await readCaptions(provider, metadata, { lang });
  return cues.length ? cues : readCaptions(provider, metadata, {});
}

/** Removes the text, shots and comparison of an older video of this name, so that they are not taken for this one's. */
function removeTextOf(folder: string, base: string): void {
  for (const file of readdirSync(folder))
    if (
      file.startsWith(`${base}.`) &&
      /^\.([\w-]+\.)?vtt$|^\.shots\.txt$|^\.sheet-\d+\.jpg$|^\.logo\.jpg$/.test(file.slice(base.length))
    )
      rmSync(join(folder, file));
}

function toFileName(title: string): string {
  const name = foldText(title).replace(/[^a-z0-9]+/g, "-");
  return name.slice(0, 60).replace(/^-+|-+$/g, "") || "video";
}
