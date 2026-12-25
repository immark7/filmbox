/** What the site itself says is said, from the tracks a provider lists. */

import type { Cue } from "../core/subtitles.ts";
import type { Metadata, Provider } from "../providers/provider.ts";

interface Wanted {
  /** Any language when it is left out. */
  lang?: string;
  /** Only what a person wrote, not what the site heard. */
  written?: boolean;
}

/** The first track that is wanted and has words; empty without one. */
export async function readCaptions(provider: Provider, metadata: Metadata, { lang, written }: Wanted): Promise<Cue[]> {
  for (const track of metadata.subtitles) {
    if ((lang && !isIn(lang, track.lang)) || (written && track.automatic)) continue;
    const cues = await provider.getSubtitles?.(metadata, track);
    if (cues?.length) return cues;
  }
  return [];
}

/** Whether a track named `name` (`vi`, `zh-Hans`, `ko-orig`) is in `lang`. */
function isIn(lang: string, name: string): boolean {
  return name.toLowerCase().split(/[-_]/)[0] === lang.toLowerCase();
}
