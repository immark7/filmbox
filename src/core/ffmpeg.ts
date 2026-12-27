/** The only module that runs ffmpeg: how long a file really is, cuts, frames and sound. */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import installed from "ffmpeg-static";
import type { Span } from "./clip.ts";
import { DISK_FULL, diskFailure, Failure } from "./failure.ts";
import { findOnPath, run } from "./process.ts";

let ready: Promise<string> | undefined;

/** The ffmpeg on PATH, else ffmpeg-static's, which is fetched now when the package manager skipped its install. */
export function ffmpegPath(): Promise<string> {
  ready ??= findFfmpeg();
  return ready;
}

async function findFfmpeg(): Promise<string> {
  const own = findOnPath("ffmpeg");
  const path = own ?? (installed as unknown as string | null);
  if (!path) throw new Failure("setup", `no ffmpeg build for ${process.platform} ${process.arch}`, "install ffmpeg");
  // ffmpeg-static's Linux build crashes on the system's character tables, which it loads to read the name in a .ts
  // stream. Every program started from here on inherits a folder without them.
  if (!own) process.env.GCONV_PATH = "/nonexistent";
  if (!existsSync(path)) {
    console.error("fetching ffmpeg (about 80 MB, once)");
    const done = await run(process.execPath, [join(dirname(path), "install.js")]);
    if (!existsSync(path))
      throw new Failure("setup", `ffmpeg could not be fetched: ${done.err.trim()}`, "install ffmpeg");
  }
  return path;
}

async function runFfmpeg(args: string[], onData?: (chunk: Buffer) => void | Promise<void>): Promise<Buffer> {
  const done = await run(await ffmpegPath(), ["-v", "error", ...args], onData ? { onData } : {});
  if (done.code) {
    const said = done.err.trim().split("\n").at(-1) ?? "ffmpeg failed";
    throw DISK_FULL.test(done.err) ? diskFailure(said) : new Failure("clip", `ffmpeg: ${said}`);
  }
  return done.out;
}

/** The hours, minutes and seconds a pattern found, as seconds. */
const toSeconds = ([, h, m, s]: RegExpMatchArray) => Number(h) * 3600 + Number(m) * 60 + Number(s);

interface VideoFacts {
  duration: number;
  width: number;
  height: number;
  fps: number;
}

export async function probe(path: string): Promise<VideoFacts> {
  const { err } = await run(await ffmpegPath(), ["-hide_banner", "-i", path]);
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(err);
  const size = /Video:.*?(\d{2,5})x(\d{2,5})/.exec(err);
  if (!time || !size) throw new Failure("usage", `not a video ffmpeg can read: ${path}`);
  return {
    duration: toSeconds(time),
    width: Number(size[1]),
    height: Number(size[2]),
    fps: Number(/([\d.]+) fps/.exec(err)?.[1] ?? 25),
  };
}

/** Seconds the picture (`v`) or the sound (`a`) really lasts, whatever the file's header says; 0 without one. */
export async function measureDuration(path: string, stream: "v" | "a"): Promise<number> {
  const args = ["-hide_banner", "-i", path, "-map", `0:${stream}:0`, "-c", "copy", "-f", "null", "-"];
  const time = [...(await run(await ffmpegPath(), args)).err.matchAll(/time=(\d+):(\d+):([\d.]+)/g)].at(-1);
  return time ? toSeconds(time) : 0;
}

/** The parts of a stream, one after another in `source`, as one video. Each part may count its time from anywhere, so a
 *  jump of more than a second starts where the part before it ended. */
export async function joinParts(source: string, out: string): Promise<void> {
  await runFfmpeg(["-y", "-dts_delta_threshold", "1", "-i", source, "-c", "copy", out]);
}

/** The span of `source`, encoded again so that it begins exactly there, its picture through `filter`. */
export async function cutSection(source: string, out: string, [start, end]: Span, filter = "null"): Promise<void> {
  const video = ["-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p"];
  await runFfmpeg([
    "-y",
    "-ss",
    `${start}`,
    "-t",
    `${end - start}`,
    "-i",
    source,
    "-vf",
    filter,
    ...video,
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    out,
  ]);
}

/** One frame at `time` through `filter`, as PNG (empty when there is none). */
export function readFrame(path: string, time: number, filter: string): Promise<Buffer> {
  const out = ["-frames:v", "1", "-vf", filter, "-f", "image2", "-c:v", "png", "-"];
  return runFfmpeg(["-ss", time.toFixed(2), "-i", path, ...out]);
}

/** Every frame through `filter`, which must end in a size and a pixel format of `bytes` bytes a frame. The buffer is
 *  used again for the next frame. */
export async function eachFrame(
  path: string,
  filter: string,
  bytes: number,
  onFrame: (pixels: Buffer, index: number) => void | Promise<void>,
): Promise<void> {
  const pixels = Buffer.alloc(bytes);
  let filled = 0;
  let index = 0;
  await runFfmpeg(["-i", path, "-an", "-vf", filter, "-f", "rawvideo", "-"], async (chunk) => {
    for (let at = 0; at < chunk.length; ) {
      const taken = chunk.copy(pixels, filled, at);
      at += taken;
      filled += taken;
      if (filled === bytes) {
        await onFrame(pixels, index++);
        filled = 0;
      }
    }
  });
}

/** The sound as 16 kHz mono samples between -1 and 1. */
export async function readSound(path: string): Promise<Float32Array> {
  const raw = await runFfmpeg(["-i", path, "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"]);
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 4)));
}
