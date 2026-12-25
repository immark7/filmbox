/** What a site can do for filmbox. All of it is here; how each site does it is in its own file, which names for every
 *  function either its own or one shared from `utils/`. */

import type { ListedClip, Span } from "../core/clip.ts";
import { Failure } from "../core/failure.ts";
import type { Cue } from "../core/subtitles.ts";

/** A function with a `?` is one that a site may not have. `M` is what `getMetadata` gives, with whatever this provider
 *  itself needs later to download. */
export interface Provider<M extends Metadata = Metadata> {
  name: string;
  /** Whether `target` is this provider's. The first one that says so gets it. */
  owns(target: string): boolean;

  // find
  /** Films by name, best first. */
  searchFilms?(title: string, limit: number): Promise<Film[]>;
  /** The clips of a channel, a playlist or a series, or the one clip at `target`. */
  listClips(target: string): Promise<Listing>;

  // one video
  /** What is known of the video at `url`; the two functions below take it. */
  getMetadata(url: string): Promise<M>;
  /** What one of the tracks in `metadata.subtitles` says. */
  getSubtitles?(metadata: M, track: Track): Promise<Cue[]>;
  /** The path of the video, or of `span` of it, at most `height` high: a new file in `folder`, or a local one where it
   *  is. */
  download(metadata: M, folder: string, height: number, span?: Span): Promise<string>;
}

export interface Film {
  title: string;
  /** What `listClips` takes. */
  url: string;
}

export interface Listing {
  clips: ListedClip[];
  /** More clips may come, so it is worth saving and asking again. */
  growing: boolean;
}

export interface Metadata {
  title: string | null;
  channel: string | null;
  /** Seconds, when the site says. */
  duration: number | null;
  /** Of the best picture, 0 when the site does not say. */
  height: number;
  /** The tracks that can be asked for, best first. */
  subtitles: Track[];
}

export interface Track {
  /** `vi`, `zh-Hans`, `ko-orig` */
  lang: string;
  /** The site heard it itself; no person wrote it. */
  automatic: boolean;
}

/** For `getMetadata`, when `url` is a list. */
export function notOneVideo(url: string): Failure {
  return new Failure("usage", `${url} is a list, not one video`, "add it with: filmbox add <url>");
}
