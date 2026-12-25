/** What is said in a video, by the cheapest way that works. */

import { Failure } from "../core/failure.ts";
import { withTempFolder } from "../core/process.ts";
import { dataDir } from "../core/storage.ts";
import type { Cue } from "../core/subtitles.ts";
import type { Metadata, Provider } from "../providers/provider.ts";
import { readCaptions } from "./captions.ts";
import { readBurnedSubtitles } from "./ocr.ts";
import { readSpeech } from "./speech.ts";

const LONG = 20 * 60; // reading the picture or the sound of a longer video takes many minutes, so it must be asked for
const READ_HEIGHT = 480; // enough to read a subtitle

/** Captions in `lang`, else the subtitles on the picture, else captions in another language, else the speech. */
export async function readDialogue(
  provider: Provider,
  metadata: Metadata,
  lang: string,
  long: boolean,
): Promise<Cue[]> {
  const captions = await readCaptions(provider, metadata, { lang });
  if (captions.length) return captions;
  if (!long && (metadata.duration ?? 0) > LONG) {
    const other = await readCaptions(provider, metadata, {});
    if (other.length) return other;
    throw new Failure("clip", "no captions, and too long to read", "add --long to read it");
  }
  // in the data folder, for the system's temporary folder is often in memory, which a film would fill
  return withTempFolder(dataDir(), async (folder) => {
    const file = await provider.download(metadata, folder, READ_HEIGHT);
    const ways = [
      () => readBurnedSubtitles(file, lang),
      () => readCaptions(provider, metadata, {}),
      () => readSpeech(file),
    ];
    for (const read of ways) {
      const cues = await read();
      if (cues.length) return cues;
    }
    throw new Failure("clip", "nothing is said in it");
  });
}
