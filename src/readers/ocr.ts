/** Reads the subtitles burned into a picture, with Tesseract. */

import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import sharp from "sharp";
import { createScheduler, createWorker, type Line, OEM, PSM, type Word } from "tesseract.js";
import { Failure } from "../core/failure.ts";
import { eachFrame, probe, readFrame } from "../core/ffmpeg.ts";
import { fetchBytes } from "../core/http.ts";
import { dataDir, writeWhole } from "../core/storage.ts";
import type { Cue } from "../core/subtitles.ts";

const FPS = 2; // a subtitle stays at least half a second
const BAND = 0.3; // subtitles sit in the bottom of the frame…
const MIDDLE = 0.86; // …and in its middle
const WIDTH = 1240; // the band is read at this width: small text keeps its accents
const INK = 200; // gray level of subtitle text
const MIN_INK = 0.002; // share of the band that must be text-bright before it is read
const SAME_INK = 0.6; // overlap of text pixels at which the same subtitle is still on screen
const SAME_TEXT = 0.8; // likeness at which two readings are one subtitle
const MARGIN = 12; // white around the band, which Tesseract reads better than text at the edge
const PROBES = 60; // frames looked at to see whether there are subtitles at all
const SHOWN = 10; // of them must have text: measured 16 or more with subtitles, 5 or fewer without

interface Reading {
  text: string;
  /** More for more letters read with more confidence. */
  score: number;
}

interface Size {
  width: number;
  height: number;
}

interface Band extends Size {
  pixels: Buffer;
}

/** Reads the subtitle band twice a second. A frame is read only when its text pixels changed, and a cue runs while the
 *  same text stays on screen. Empty when the sample frames hold no text. */
export async function readBurnedSubtitles(video: string, lang: string): Promise<Cue[]> {
  const facts = await probe(video);
  const height = Math.round((WIDTH * BAND * facts.height) / (MIDDLE * facts.width));
  const crop = `crop=iw*${MIDDLE}:ih*${BAND}:iw*${(1 - MIDDLE) / 2}:ih*${1 - BAND},scale=${WIDTH}:${height},format=gray`;
  const engine = await startEngine(lang);
  try {
    const hasText = async (time: number) => {
      const png = await readFrame(video, time, crop);
      if (!png.length) return false;
      const pixels = await sharp(png).toColourspace("b-w").raw().toBuffer();
      return (await engine.read({ pixels, width: WIDTH, height })).text !== "";
    };
    const times = Array.from({ length: PROBES }, (_, i) => (facts.duration * (i + 0.5)) / PROBES);
    let withText = 0;
    while (times.length && withText < SHOWN)
      withText += (await Promise.all(times.splice(0, engine.atOnce).map(hasText))).filter(Boolean).length;
    if (withText < SHOWN) return [];

    const shown: { start: number; end: number; ink: Uint8Array; reading: Promise<Reading> }[] = [];
    await eachFrame(video, `fps=${FPS},${crop}`, WIDTH * height, async (pixels, index) => {
      const start = index / FPS;
      const end = start + 1 / FPS;
      const ink = pixels.map((level) => (level > INK ? 1 : 0));
      const last = shown.at(-1);
      if (last?.end === start && overlapOf(ink, last.ink) >= SAME_INK) {
        last.end = end;
      } else if (ink.reduce((sum, on) => sum + on, 0) >= MIN_INK * ink.length) {
        shown.push({ start, end, ink, reading: engine.read({ pixels: Buffer.from(pixels), width: WIDTH, height }) });
        await shown.at(-engine.atOnce)?.reading; // the picture is decoded faster than it is read
      }
    });

    const cues: (Cue & { score: number })[] = [];
    for (const { start, end, reading } of shown) {
      const { text, score } = await reading;
      const last = cues.at(-1);
      if (last?.end === start && text && likenessOf(text, last.text) >= SAME_TEXT) {
        last.end = end;
        if (score > last.score) Object.assign(last, { text, score });
      } else if (text) cues.push({ start, end, text, score });
    }
    return cues.map(({ start, end, text }) => ({ start, end, text }));
  } finally {
    await engine.close();
  }
}

/** Tesseract's names for the languages people write subtitles in. */
const TESSERACT: Record<string, string> = {
  ar: "ara",
  de: "deu",
  en: "eng",
  es: "spa",
  fr: "fra",
  hi: "hin",
  id: "ind",
  it: "ita",
  ja: "jpn",
  ko: "kor",
  ms: "msa",
  nl: "nld",
  pl: "pol",
  pt: "por",
  ru: "rus",
  th: "tha",
  tr: "tur",
  uk: "ukr",
  vi: "vie",
  zh: "chi_sim",
};

async function startEngine(lang: string) {
  const language = TESSERACT[lang];
  if (!language)
    throw new Failure(
      "usage",
      `cannot read subtitles in '${lang}'`,
      `--lang is one of: ${Object.keys(TESSERACT).join(" ")}`,
    );
  const spaced = lang !== "zh" && lang !== "ja";
  const count = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
  await installLanguage(language);
  const scheduler = createScheduler();
  const addWorker = async () => {
    const local = { langPath: dataDir("models"), gzip: false, cacheMethod: "none" };
    const worker = await createWorker(language, OEM.LSTM_ONLY, local);
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: "150" });
    scheduler.addWorker(worker);
  };
  await Promise.all(Array.from({ length: count }, addWorker));

  const recognize = async (image: Buffer, size: Size): Promise<Reading> => {
    const { data } = await scheduler.addJob("recognize", image, {}, { blocks: true, text: false });
    const lines = (data.blocks ?? []).flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines));
    const words = lines.flatMap((line) => subtitleWords(line, size));
    const text = words.map((w) => w.text).join(spaced ? " " : "");
    if (text.replace(/[^\p{L}\p{N}]/gu, "").length < (spaced ? 3 : 2)) return { text: "", score: 0 };
    return { text, score: words.reduce((sum, w) => sum + (w.confidence - 50) * w.text.length, 0) };
  };
  return {
    atOnce: 2 * count,
    /** The best of three ways to part the text from the picture: no single one suits every film. */
    async read(band: Band): Promise<Reading> {
      const images = await Promise.all([keepBrighterThan(band, 200), keepBrighterThan(band, 238), keepOutlined(band)]);
      const size = { width: band.width + 2 * MARGIN, height: band.height + 2 * MARGIN };
      const readings = await Promise.all(images.map((image) => recognize(image, size)));
      return readings.reduce((best, reading) => (reading.score > best.score ? reading : best));
    },
    close: () => scheduler.terminate(),
  };
}

/** Fetched here and not by Tesseract, which crashes the program when it cannot. */
async function installLanguage(language: string): Promise<void> {
  const file = join(dataDir("models"), `${language}.traineddata`);
  if (existsSync(file)) return;
  const url = `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${language}/4.0.0_best_int/${language}.traineddata.gz`;
  writeWhole(file, gunzipSync(await fetchBytes(url, `what reads '${language}'`)));
}

/** The words of a line that are a subtitle's. Leaves, faces and lights read as letters too, but a subtitle stands in the
 *  middle, is not tall and is read with confidence. */
function subtitleWords(line: Line, { width, height }: Size): Word[] {
  const words = line.words.filter(
    ({ text, confidence, bbox }) => confidence >= 40 && /[\p{L}\p{N}]/u.test(text) && bbox.y1 - bbox.y0 < height / 3,
  );
  const off = (from: number, to: number) => Math.abs((words[from]!.bbox.x0 + words[to]!.bbox.x1) / 2 / width - 0.5);
  const stray = (i: number) => words[i]!.text.replace(/[^\p{L}\p{N}]/gu, "").length <= 2;
  let [first, last] = [0, words.length - 1];
  while (first < last && off(first, last) > 0.02) {
    if (stray(first) && off(first + 1, last) < off(first, last)) first++;
    else if (stray(last) && off(first, last - 1) < off(first, last)) last--;
    else break;
  }
  const kept = words.slice(first, last + 1);
  const sure = kept.reduce((sum, word) => sum + word.confidence, 0) / kept.length;
  return kept.length && sure >= 65 && off(first, last) < 0.12 ? kept : [];
}

/** Black where the band is brighter than `level`: subtitles are white. */
function keepBrighterThan(band: Band, level: number): Promise<Buffer> {
  return toPage(
    band,
    band.pixels.map((gray) => (gray > level ? 0 : 255)),
  );
}

/** Black where the band is brighter than what is around it: this finds text on a pale picture. */
async function keepOutlined(band: Band): Promise<Buffer> {
  const { pixels, width, height } = band;
  const raw = { width, height, channels: 1 as const };
  const around = await sharp(pixels, { raw }).blur(14).toColourspace("b-w").raw().toBuffer();
  return toPage(
    band,
    pixels.map((gray, i) => 255 - Math.max(0, Math.min(255, (gray - around[i]! - 25) * 3))),
  );
}

function toPage({ width, height }: Band, pixels: Uint8Array): Promise<Buffer> {
  const margin = { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN, background: "white" };
  return sharp(pixels, { raw: { width, height, channels: 1 } })
    .extend(margin)
    .png({ compressionLevel: 1 })
    .toBuffer();
}

function overlapOf(a: Uint8Array, b: Uint8Array): number {
  let [both, either] = [0, 0];
  for (let i = 0; i < a.length; i++) {
    both += a[i]! & b[i]!;
    either += a[i]! | b[i]!;
  }
  return either ? both / either : 1;
}

/** 1 for the same text, 0 for nothing in common (by edit distance). */
function likenessOf(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length, 1);
}
