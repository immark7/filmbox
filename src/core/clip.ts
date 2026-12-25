/** A clip as a provider lists it. */
export interface ListedClip {
  /** The same every time: what is said in the clip is stored under it. */
  id: string;
  url: string;
  title: string;
  channel: string | null;
  /** Seconds, when the site says. */
  duration: number | null;
}

/** A clip as the library keeps it. */
export interface Clip extends ListedClip {
  height: number;
  /** It came from a saved source. */
  saved: boolean;
}

/** `start` and `end` in seconds. */
export type Span = [start: number, end: number];
