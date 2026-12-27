/** Logos burned into a film: finds the marks that stay still while the picture changes, and fills them from the picture
 *  around them. */

import sharp from "sharp";
import { Failure } from "./failure.ts";
import { probe, readFrame } from "./ffmpeg.ts";

// Every number of the search is for a frame of this size.
const WIDTH = 1280;
const HEIGHT = 720;
const FRAMES = 36;
const LEAST_FILM = 600; // seconds; in a shorter video the scenery stays still too
const EDGE = 14; // gray levels between neighbours
const STILL = 0.3; // share of the frames in which a mark's edge shows
const RIM = 5; // rows at the top and bottom of the frame that a fill leaves
const MOST_LOGOS = 4;
const MOST_COVERED = 0.05; // of the picture

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The ffmpeg filter that fills the logos of a whole film. */
export async function createLogoFilter(path: string): Promise<string> {
  const { duration, width, height } = await probe(path);
  if (duration < LEAST_FILM)
    throw new Failure("usage", "too short to tell a logo from the scenery", "get the whole film, then its section");

  const { stillness, brightness } = await compareFrames(path, duration);
  const bars = findBars(stillness, brightness);
  const logos = findLogos(stillness);
  if (!logos.length) throw new Failure("usage", "no logo found", "leave out --no-logo");
  const covered = logos.reduce((sum, { left, top, right, bottom }) => sum + (right - left) * (bottom - top), 0);
  if (logos.length > MOST_LOGOS || covered > MOST_COVERED * WIDTH * HEIGHT)
    throw new Failure("usage", "cannot tell its logo from the scenery", "take another copy, or leave out --no-logo");

  const scaleX = width / WIDTH;
  const scaleY = height / HEIGHT;
  return drawFilter(
    logos.map(({ left, top, right, bottom }) => ({
      left: Math.floor(left * scaleX),
      top: Math.floor(top * scaleY),
      right: Math.ceil(right * scaleX),
      bottom: Math.ceil(bottom * scaleY),
    })),
    { left: 0, top: toEven(bars.top * scaleY), right: width, bottom: toEven(bars.bottom * scaleY) },
  );
}

/** For each pixel, the share of the film's frames with an edge there; for each row, its mean brightness. */
async function compareFrames(path: string, duration: number) {
  const stillness = new Float32Array(WIDTH * HEIGHT);
  const brightness = new Float32Array(HEIGHT);
  let read = 0;
  const readOne = async (index: number) => {
    const time = duration * (0.04 + (0.92 * (index + 0.5)) / FRAMES);
    const png = await readFrame(path, time, `scale=${WIDTH}:${HEIGHT},format=gray`);
    if (!png.length) return;
    const gray = await sharp(png).toColourspace("b-w").raw().toBuffer();
    read++;
    for (let y = 0; y < HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++) {
        const at = y * WIDTH + x;
        const value = gray[at]!;
        const across = x + 1 < WIDTH ? Math.abs(gray[at + 1]! - value) : 0;
        const down = y + 1 < HEIGHT ? Math.abs(gray[at + WIDTH]! - value) : 0;
        if (across + down > EDGE) stillness[at]!++;
        brightness[y]! += value / WIDTH;
      }
  };
  for (let first = 0; first < FRAMES; first += 4) await Promise.all([0, 1, 2, 3].map((i) => readOne(first + i)));
  if (read < FRAMES / 2) throw new Failure("clip", "its frames cannot be read");
  return { stillness: stillness.map((n) => n / read), brightness: brightness.map((sum) => sum / read) };
}

/** The rows the picture lies between, when black bars are above and below it. */
function findBars(stillness: Float32Array, brightness: Float32Array): { top: number; bottom: number } {
  const isBorder = (y: number) => {
    let edges = 0;
    for (let x = 0; x < WIDTH; x++) if (!isSubtitle(x) && stillness[y * WIDTH + x]! >= STILL) edges++;
    return edges > 0.6 * (WIDTH - 820);
  };
  const isDark = (from: number, to: number) => brightness.subarray(from, to).every((mean) => mean < 40);
  let top = 0;
  let bottom = HEIGHT;
  for (let y = 4; y < 180; y++) if (isBorder(y) && isDark(0, y)) top = y + 1;
  for (let y = HEIGHT - 5; y > 540; y--) if (isBorder(y) && isDark(y + 1, HEIGHT)) bottom = y + 1;
  return { top, bottom };
}

/** Whether a column can hold subtitles, whose place is as still as a logo's. */
function isSubtitle(x: number): boolean {
  return x >= 230 && x < 1050;
}

function findLogos(stillness: Float32Array): Box[] {
  const still = Uint8Array.from(stillness, (share) => (share >= STILL ? 1 : 0));
  const rows = new Uint16Array(HEIGHT);
  const columns = new Uint16Array(WIDTH);
  for (const [at, on] of still.entries())
    if (on) {
      rows[Math.floor(at / WIDTH)]!++;
      columns[at % WIDTH]!++;
    }
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const isFrame = rows[y]! > 450 || columns[x]! > 400; // a black bar's border
      const isMargin = y < 3 || y >= HEIGHT - 3 || x < 2 || x >= WIDTH - 2;
      const isMiddle = y >= 180 && y < 540 && x >= 200 && x < 1080;
      if (isFrame || isMargin || isMiddle || (y >= 500 && isSubtitle(x))) still[y * WIDTH + x] = 0;
    }
  const near = countAround(still, 9);
  const strokes = still.map((on, at) => (on && near[at]! > 25 ? 1 : 0));
  return boxGroups(countAround(strokes, 12));
}

/** For each pixel, how many are set in the square that reaches `radius` to each side. */
function countAround(mask: Uint8Array, radius: number): Int32Array {
  const wide = WIDTH + 1;
  const sums = new Int32Array(wide * (HEIGHT + 1));
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++)
      sums[(y + 1) * wide + x + 1] =
        mask[y * WIDTH + x]! + sums[y * wide + x + 1]! + sums[(y + 1) * wide + x]! - sums[y * wide + x]!;
  const counts = new Int32Array(mask.length);
  for (let y = 0; y < HEIGHT; y++)
    for (let x = 0; x < WIDTH; x++) {
      const [x0, x1] = [Math.max(0, x - radius), Math.min(WIDTH, x + radius + 1)];
      const [y0, y1] = [Math.max(0, y - radius) * wide, Math.min(HEIGHT, y + radius + 1) * wide];
      counts[y * WIDTH + x] = sums[y1 + x1]! - sums[y0 + x1]! - sums[y1 + x0]! + sums[y0 + x0]!;
    }
  return counts;
}

/** A box around each group of touching pixels, 5 wider than its strokes. */
function boxGroups(grown: Int32Array): Box[] {
  const boxes: Box[] = [];
  const seen = new Uint8Array(grown.length);
  for (let first = 0; first < grown.length; first++) {
    if (!grown[first] || seen[first]) continue;
    const box: Box = { left: WIDTH, top: HEIGHT, right: 0, bottom: 0 };
    const waiting = [first];
    seen[first] = 1;
    let size = 0;
    for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
      const x = at % WIDTH;
      const y = Math.floor(at / WIDTH);
      size++;
      box.left = Math.min(box.left, x + 7);
      box.right = Math.max(box.right, x - 6);
      box.top = Math.min(box.top, y + 7);
      box.bottom = Math.max(box.bottom, y - 6);
      const sides = [x > 0 ? at - 1 : -1, x + 1 < WIDTH ? at + 1 : -1, at - WIDTH, at + WIDTH];
      for (const side of sides)
        if (grown[side] && !seen[side]) {
          seen[side] = 1;
          waiting.push(side);
        }
    }
    if (size >= 900) boxes.push(toEdges(box)); // smaller is a speck
  }
  return boxes;
}

/** Moves a side that nearly touches the frame's edge to it: strokes left between them would smear into the fill. At the
 *  top and bottom it stops short, as many copies have their outermost rows darker, which would smear too. */
function toEdges({ left, top, right, bottom }: Box): Box {
  return {
    left: left < 12 ? 0 : left,
    top: top < 12 ? RIM : top,
    right: right > WIDTH - 12 ? WIDTH : right,
    bottom: bottom > HEIGHT - 12 ? HEIGHT - RIM : bottom,
  };
}

/** Fills each box. The part in a black bar is painted black: filled together, the bar would run into the picture. */
function drawFilter(boxes: Box[], picture: Box): string {
  const tall = picture.bottom - picture.top;
  const fills = boxes.flatMap(({ left, top, right, bottom }) => {
    // delogo reads the pixels around its box, so one must be left on every side
    const [x0, x1] = [Math.max(1, left), Math.min(picture.right - 1, right)];
    const [y0, y1] = [Math.max(1, top - picture.top), Math.min(tall - 1, bottom - picture.top)];
    return y1 - y0 > 2 ? [`delogo=x=${x0}:y=${y0}:w=${x1 - x0}:h=${y1 - y0}`] : [];
  });
  const paints = boxes.flatMap(({ left, top, right, bottom }) =>
    [
      [top, Math.min(bottom, picture.top)],
      [Math.max(top, picture.bottom), bottom],
    ].flatMap(([y0, y1]) =>
      y1! > y0! ? [`drawbox=x=${left}:y=${y0}:w=${right - left}:h=${y1! - y0!}:color=black:t=fill`] : [],
    ),
  );
  if (!paints.length && picture.top === 0) return fills.join(",");
  const crop = `crop=${picture.right}:${tall}:0:${picture.top}`;
  return [
    "split[all][part]",
    `[part]${[crop, ...fills].join(",")}[picture]`,
    `[all]${paints.join(",") || "null"}[bars]`,
    `[bars][picture]overlay=0:${picture.top}`,
  ].join(";");
}

function toEven(row: number): number {
  return Math.round(row / 2) * 2;
}
