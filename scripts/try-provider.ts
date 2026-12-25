/** `pnpm try <provider> <film name | url | file>`: runs every function of one provider for real, for sites change and no
 *  test without a network sees it. Fetches 10 seconds; keeps nothing. */

import { tmpdir } from "node:os";
import { measureDuration } from "../src/core/ffmpeg.ts";
import { withTempFolder } from "../src/core/process.ts";
import { formatTime } from "../src/core/subtitles.ts";
import { createProviders } from "../src/providers/index.ts";

const SECONDS = 10;

const [name, target] = process.argv.slice(2);
const providers = createProviders([]);
const provider = providers.find((one) => one.name === name);
if (!provider || !target) {
  console.error(`usage: pnpm try <${providers.map((one) => one.name).join(" | ")}> <film name | url | file>`);
  process.exit(2);
}

let url = target;
if (provider.searchFilms && !provider.owns(target)) {
  const films = await provider.searchFilms(target, 3);
  for (const film of films) report("searchFilms", `${film.title}  ${film.url}`);
  url = films[0]?.url ?? fail("no film found");
}

const { clips, growing } = await provider.listClips(url);
const clip = clips[0] ?? fail("no clip listed");
report("listClips", `${clips.length} clips, ${growing ? "may grow" : "complete"}; first: ${clip.title}  ${clip.url}`);

const metadata = await provider.getMetadata(clip.url);
const { title, duration, height, subtitles } = metadata;
report("getMetadata", `${title}, ${formatTime(duration ?? 0)}, ${height}p, ${subtitles.length} subtitle tracks`);

const track = subtitles[0];
if (track) {
  const cues = (await provider.getSubtitles?.(metadata, track)) ?? [];
  report("getSubtitles", `${track.lang}${track.automatic ? " (automatic)" : ""}: ${cues.length} cues`);
}

const start = Math.max(0, (duration ?? 0) / 2 - SECONDS);
const lengths = await withTempFolder(tmpdir(), async (folder) => {
  const file = await provider.download(metadata, folder, 480, [start, start + SECONDS]);
  return Promise.all([measureDuration(file, "v"), measureDuration(file, "a")]);
});
const [picture, sound] = lengths.map((seconds) => seconds.toFixed(1));
report("download", `from ${formatTime(start)}: picture ${picture} s, sound ${sound} s of ${SECONDS} s`);
if (Math.min(...lengths) < SECONDS - 0.5) fail("the section is not whole");

function report(what: string, result: string): void {
  console.log(`${what.padEnd(13)}${result}`);
}

function fail(reason: string): never {
  console.error(`failed: ${reason}`);
  process.exit(1);
}
