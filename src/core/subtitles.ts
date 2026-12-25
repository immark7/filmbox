/** Cues: timed text, read from and written to WebVTT. */

import { writeFileSync } from "node:fs";
import type { Span } from "./clip.ts";
import { Failure } from "./failure.ts";

export interface Cue {
  start: number;
  end: number;
  text: string;
}

/** `75`, `1:15`, `0:01:15.5` or `00:01:15,500` as seconds. */
export function parseTime(time: string): number {
  const parts = time.trim().replace(",", ".").split(":");
  if (parts.length > 3 || !parts.every((p) => /^\d+(\.\d+)?$/.test(p)))
    throw new Failure("usage", `not a time: '${time}'`, "use seconds, m:ss or h:mm:ss");
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

const two = (n: number) => String(n).padStart(2, "0");

/** `372.4` as `6:12`, the form a person types. */
export function formatTime(time: number): string {
  const [h, m, s] = [Math.floor(time / 3600), Math.floor((time % 3600) / 60), Math.floor(time % 60)];
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

function formatStamp(time: number): string {
  const ms = Math.round(time * 1000);
  const s = Math.floor(ms / 1000);
  return `${two(Math.floor(s / 3600))}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}.${String(ms % 1000).padStart(3, "0")}`;
}

/** The cues of a WebVTT or SRT text. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replaceAll("\r\n", "\n").split(/\n\s*\n/)) {
    const timing = /([\d:.,]+) --> ([\d:.,]+).*/.exec(block);
    if (!timing) continue;
    const said = block
      .slice(timing.index + timing[0].length)
      .replace(/<[^>]+>/g, "")
      .trim()
      .replace(/\s+/g, " ");
    if (said) cues.push({ start: parseTime(timing[1]!), end: parseTime(timing[2]!), text: said });
  }
  return cues;
}

export function writeSubtitles(path: string, cues: Cue[], note?: string): void {
  const blocks = ["WEBVTT", ...(note ? [`NOTE ${note}`] : [])];
  for (const cue of cues) blocks.push(`${formatStamp(cue.start)} --> ${formatStamp(cue.end)}\n${cue.text}`);
  writeFileSync(path, `${blocks.join("\n\n")}\n`);
}

/** The cues heard between `start` and `end`, on a clock that begins at `start`. */
export function cutCues(cues: Cue[], [start, end]: Span): Cue[] {
  return cues
    .filter((cue) => cue.end > start && cue.start < end)
    .map((cue) => ({ start: Math.max(0, cue.start - start), end: Math.min(end, cue.end) - start, text: cue.text }));
}
