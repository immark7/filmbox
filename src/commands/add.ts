/** `add`: lists sources and reads what is said in their clips into the library, a small run at a time. */

import type { Clip, ListedClip } from "../core/clip.ts";
import { Failure, isFailure } from "../core/failure.ts";
import { foldText, type Library, type Source } from "../core/library.ts";
import type { Cue } from "../core/subtitles.ts";
import { findProvider } from "../providers/index.ts";
import type { Provider } from "../providers/provider.ts";
import { readDialogue } from "../readers/dialogue.ts";

const AT_ONCE = 4; // sources listed side by side
const MIN_SECONDS = 60; // shorter is a teaser
const MIN_HEIGHT = 720;

export interface AddOptions {
  match: string;
  limit: number;
  lang: string;
  long: boolean;
}

interface Waiting {
  clip: ListedClip;
  lang: string;
  /** It came from a saved source. */
  saved: boolean;
  /** The person asked for this very clip, so its length and height are their choice. */
  named: boolean;
}

/** Reads up to `limit` clips of `targets` (every saved source when there are none) that are not in the library. */
export async function addSources(library: Library, providers: Provider[], targets: string[], options: AddOptions) {
  const { match, limit, lang } = options;
  if (match && !targets.length)
    throw new Failure("usage", "--match goes with a source", "saved sources keep their own match in sources.txt");
  const sources = targets.length ? targets.map((url) => ({ url, lang, match })) : library.sources();
  const waiting = await listWaiting(library, providers, sources, options.long);
  const now = waiting.slice(0, limit);
  let read = 0;
  for (const [i, next] of now.entries()) {
    console.error(`[${i + 1}/${now.length}] ${next.clip.title}`);
    try {
      library.addClip(...(await readClip(providers, next, options.long)));
      read++;
    } catch (error) {
      if (!isFailure(error, "clip")) throw error;
      console.error(`  skipped: ${error.message}${error.hint ? ` (${error.hint})` : ""}`);
      library.dropClip(next.clip);
    }
  }
  return { read, skipped: now.length - read, waiting: waiting.length - now.length };
}

/** The clips of `sources` that are to be read, each once. */
async function listWaiting(library: Library, providers: Provider[], sources: Source[], long: boolean) {
  const known = library.knownIds();
  const waiting = new Map<string, Waiting>();
  for (const { source, clips, saved, named } of await listSources(library, providers, sources)) {
    const wanted = source.match
      .split(",")
      .map((words) => foldText(words).trim())
      .filter(Boolean);
    for (const clip of clips) {
      const teaser = !named && clip.duration !== null && clip.duration < MIN_SECONDS;
      const matches = !wanted.length || wanted.some((words) => foldText(clip.title).includes(words));
      // a clip that was skipped before is tried again when it is asked for
      const done = named || long ? library.getClip(clip.id) !== undefined : known.has(clip.id);
      if (!done && !teaser && matches && !waiting.has(clip.id))
        waiting.set(clip.id, { clip, lang: source.lang, saved, named });
    }
  }
  return [...waiting.values()];
}

/** Listing a channel takes most of a minute, so a few are listed at once. */
async function listSources(library: Library, providers: Provider[], sources: Source[]) {
  const listed = [];
  for (let first = 0; first < sources.length; first += AT_ONCE) {
    const some = sources.slice(first, first + AT_ONCE);
    listed.push(...(await Promise.all(some.map((source) => listSource(library, providers, source)))));
  }
  return listed;
}

/** The clips of `source`, which is saved when more may come. It is `named` when it is itself one clip. */
async function listSource(library: Library, providers: Provider[], source: Source) {
  console.error(`listing ${source.url}`);
  const { clips, growing } = await findProvider(providers, source.url).listClips(source.url);
  if (growing) library.saveSource(source);
  return { source, clips, saved: growing, named: !growing && clips.length === 1 };
}

async function readClip(
  providers: Provider[],
  { clip, lang, saved, named }: Waiting,
  long: boolean,
): Promise<[Clip, Cue[]]> {
  const provider = findProvider(providers, clip.url);
  const metadata = await provider.getMetadata(clip.url).catch((error: unknown) => {
    // the source named this url, not the person: it is one clip to skip
    throw isFailure(error, "usage") ? new Failure("clip", error.message, error.hint) : error;
  });
  const { height, duration, channel } = metadata;
  if (!named && height && height < MIN_HEIGHT) throw new Failure("clip", `only ${height}p`);
  const cues = await readDialogue(provider, metadata, lang, named || long);
  return [{ ...clip, height, duration, channel: channel ?? clip.channel, saved }, cues];
}
