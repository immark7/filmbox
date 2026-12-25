/** `shots`: a video's shots for writing against it, as `<name>.shots.txt` (shot, seconds, what is said over it) and
 *  contact sheets of 36 numbered shots. Used again while the list is newer than the video. */

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import sharp from "sharp";
import { Failure } from "../core/failure.ts";
import { eachFrame, probe, readFrame } from "../core/ffmpeg.ts";
import { type Cue, parseSubtitles } from "../core/subtitles.ts";

const WIDTH = 256;
const HEIGHT = 144;
const COLUMNS = 6;
const PER_SHEET = 36;
const DARK = 18; // mean gray below which a shot is too dark to use

// PySceneDetect's AdaptiveDetector: a cut changes far more than the two frames on each side of it do.
const RATIO = 3;
const LEAST = 15; // change below which nothing is a cut
const MIN_FRAMES = 15; // shorter than this is a flash, not a shot

export async function listShots(video: string) {
  if (!existsSync(video)) throw new Failure("usage", `no such file: ${video}`);
  const folder = dirname(video);
  const name = basename(video, extname(video));
  const listed = join(folder, `${name}.shots.txt`);
  const made = statSync(listed, { throwIfNoEntry: false });
  if (!made || made.mtimeMs < statSync(video).mtimeMs) await writeShots(video, folder, name, listed);
  const pageOf = (file: string) => Number(file.slice(`${name}.sheet-`.length, -".jpg".length));
  return {
    list: listed,
    sheets: sheetsOf(folder, name)
      .sort((a, b) => pageOf(a) - pageOf(b))
      .map((file) => join(folder, file)),
  };
}

function sheetsOf(folder: string, name: string): string[] {
  return readdirSync(folder).filter((f) => f.startsWith(`${name}.sheet-`) && f.endsWith(".jpg"));
}

async function writeShots(video: string, folder: string, name: string, listed: string): Promise<void> {
  const { fps, duration } = await probe(video);
  const cuts = [0, ...(await detectCuts(video, fps)), duration];
  const spans = cuts.slice(1).map((end, i): [number, number] => [cuts[i]!, end]);
  const cues = readCuesBeside(folder, name);

  const lines: string[] = [];
  const thumbs: Buffer[] = [];
  for (let first = 0; first < spans.length; first += 6) {
    const some = spans.slice(first, first + 6);
    const images = await Promise.all(some.map(([a, b]) => drawThumbnail(video, (a + b) / 2)));
    for (const [i, [start, end]] of some.entries()) {
      const image = images[i]!;
      const [r, g, b] = (await sharp(image).removeAlpha().stats()).channels.map((channel) => channel.mean);
      const level = 0.299 * r! + 0.587 * g! + 0.114 * b!;
      const over = new Set(cues.filter((cue) => cue.start < end && cue.end > start).map((cue) => cue.text));
      const times = `${start.toFixed(1).padStart(7)}-${end.toFixed(1).padStart(7)} (${(end - start).toFixed(1).padStart(4)}s)`;
      lines.push(
        `${String(first + i + 1).padStart(3)} ${times}${level < DARK ? " DARK" : ""} ${[...over].join(" / ")}`.trimEnd(),
      );
      thumbs.push(image);
    }
  }

  for (const old of sheetsOf(folder, name)) rmSync(join(folder, old));
  for (let first = 0; first < thumbs.length; first += PER_SHEET) {
    const some = thumbs.slice(first, first + PER_SHEET);
    const parts = some.flatMap((input, i) => {
      const [left, top] = [(i % COLUMNS) * WIDTH, Math.floor(i / COLUMNS) * HEIGHT];
      return [
        { input, left, top },
        { input: drawLabel(first + i + 1), left, top },
      ];
    });
    const size = { width: COLUMNS * WIDTH, height: Math.ceil(some.length / COLUMNS) * HEIGHT };
    await sharp({ create: { ...size, channels: 3, background: "black" } })
      .composite(parts)
      .jpeg({ quality: 80 })
      .toFile(join(folder, `${name}.sheet-${first / PER_SHEET + 1}.jpg`));
  }
  writeFileSync(listed, `${lines.join("\n")}\n`); // last: it says the sheets are there
}

/** The seconds at which the picture cuts. */
async function detectCuts(video: string, fps: number): Promise<number[]> {
  const size = WIDTH * HEIGHT * 3;
  let before = new Uint8Array(size);
  let now = new Uint8Array(size);
  const changes: number[] = [];
  await eachFrame(video, `fps=${fps},scale=${WIDTH}:${HEIGHT},format=rgb24`, size, (pixels, index) => {
    toHsv(pixels, now);
    let sum = 0;
    for (let i = 0; i < size; i++) sum += Math.abs(now[i]! - before[i]!);
    changes.push(index ? sum / size : 0);
    [before, now] = [now, before];
  });
  const cuts: number[] = [];
  let last = 0;
  for (let i = 2; i < changes.length - 2; i++) {
    const around = (changes[i - 2]! + changes[i - 1]! + changes[i + 1]! + changes[i + 2]!) / 4;
    if (changes[i]! >= LEAST && changes[i]! >= RATIO * around && i - last >= MIN_FRAMES) {
      cuts.push(i / fps);
      last = i;
    }
  }
  return cuts;
}

/** Hue (0 to 180), saturation and value, which tell a cut from a change of light. */
function toHsv(rgb: Buffer, hsv: Uint8Array): void {
  for (let i = 0; i < rgb.length; i += 3) {
    const [r, g, b] = [rgb[i]!, rgb[i + 1]!, rgb[i + 2]!];
    const value = Math.max(r, g, b);
    const range = value - Math.min(r, g, b);
    let hue = 0;
    if (range) hue = value === r ? (g - b) / range : value === g ? 2 + (b - r) / range : 4 + (r - g) / range;
    hsv[i] = (hue < 0 ? hue + 6 : hue) * 30;
    hsv[i + 1] = value ? (255 * range) / value : 0;
    hsv[i + 2] = value;
  }
}

async function drawThumbnail(video: string, time: number): Promise<Buffer> {
  const png = await readFrame(video, time, `scale=${WIDTH}:${HEIGHT}`);
  if (png.length) return png;
  return sharp({ create: { width: WIDTH, height: HEIGHT, channels: 3, background: "black" } })
    .png()
    .toBuffer();
}

function drawLabel(shot: number): Buffer {
  const text = `<text x="3" y="12" font-family="monospace" font-size="13" fill="lime">${shot}</text>`;
  return Buffer.from(`<svg width="34" height="16"><rect width="34" height="16"/>${text}</svg>`);
}

/** The timed text beside the video: its own track (`<name>.<lang>.vtt`), else what was heard or read (`<name>.vtt`). */
function readCuesBeside(folder: string, name: string): Cue[] {
  const own = readdirSync(folder).filter(
    (f) => f.startsWith(`${name}.`) && /^\.[\w-]+\.vtt$/.test(f.slice(name.length)),
  );
  const file = [...own.sort(), `${name}.vtt`].map((f) => join(folder, f)).find(existsSync);
  return file ? parseSubtitles(readFileSync(file, "utf8")) : [];
}
