/** The library: which clips are known, what is said in them, and the search over all of it.
 *
 *    sources.txt   the saved channels and playlists, one per line; a person may edit it
 *    texts/        what is said in each clip, `<clip>.vtt`, with where the clip is in its NOTE
 *    library.db    the search index, rebuilt from `texts/` when it is missing
 *
 *  It knows no site: a clip is a clip wherever it came from. */

import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Clip, ListedClip } from "./clip.ts";
import { Failure } from "./failure.ts";
import { dataDir } from "./storage.ts";
import { type Cue, formatTime, parseSubtitles, writeSubtitles } from "./subtitles.ts";

const INDEX = 1; // raise it when the tables change: the index is then rebuilt
const SAME_MOMENT = 15; // seconds within which two hits in a clip are one result

export interface Source {
  url: string;
  lang: string;
  match: string;
}

interface Hit {
  clip: string;
  title: string;
  line: string;
  at: string;
}

interface Row {
  n: number | null;
  clip: string;
  at: number;
  text: string;
  meta: string;
}

/** Text as it is compared: no case, no accents. */
export function foldText(text: string): string {
  return text.toLowerCase().replaceAll("đ", "d").normalize("NFD").replace(/\p{M}/gu, "");
}

/** The words of a text as they are indexed: CJK characters apart, for they are written without spaces, so a word is
 *  found inside a sentence. FTS5 drops the accents. */
function tokenize(text: string): string[] {
  const plain = text
    .normalize("NFC")
    .toLowerCase()
    .replaceAll("đ", "d")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, " ");
  return plain
    .replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, " $& ")
    .split(/\s+/)
    .filter(Boolean);
}

export class Library {
  private readonly folder = dataDir();
  private readonly texts = dataDir("texts");
  private readonly db = new DatabaseSync(join(this.folder, "library.db"), { timeout: 30_000 });

  constructor() {
    if (this.db.prepare("pragma user_version").get()?.user_version !== INDEX) this.rebuild();
  }

  sources(): Source[] {
    const file = join(this.folder, "sources.txt");
    const lines = existsSync(file)
      ? readFileSync(file, "utf8")
          .split("\n")
          .map((line) => line.trim())
      : [];
    return lines
      .filter((line) => line && !line.startsWith("#"))
      .map((line) => {
        const [, url, lang, match = ""] = /^(\S+) lang=(\S+)(?: match=(.+))?$/.exec(line) ?? [];
        if (url && lang) return { url, lang, match };
        throw new Failure("usage", `${file}: cannot read '${line}'`, "write: <url> lang=<code> match=<words, words>");
      });
  }

  saveSource({ url, lang, match }: Source): void {
    if (this.sources().some((s) => s.url === url && s.lang === lang && s.match === match)) return;
    appendFileSync(join(this.folder, "sources.txt"), `${url} lang=${lang}${match ? ` match=${match}` : ""}\n`);
  }

  /** Clips already read, or already found to be unusable. */
  knownIds(): Set<string> {
    return new Set(
      this.db
        .prepare("select id from clips")
        .all()
        .map((row) => row.id as string),
    );
  }

  getClip(id: string): Clip | undefined {
    const row = this.db.prepare("select meta from clips where id = ? and usable").get(id);
    return row && (JSON.parse(row.meta as string) as Clip);
  }

  readCues(clip: Clip): Cue[] {
    return parseSubtitles(readFileSync(this.textFile(clip), "utf8"));
  }

  addClip(clip: Clip, cues: Cue[]): void {
    writeSubtitles(this.textFile(clip), cues, JSON.stringify(clip));
    this.inTransaction(() => this.indexClip(clip, cues));
  }

  /** Marks a clip that cannot be used, so that it is neither returned nor tried again. */
  dropClip(clip: ListedClip): void {
    const mark = "insert into clips(id, meta, usable) values(?, ?, 0) on conflict(id) do update set usable = 0";
    this.db.prepare(mark).run(clip.id, JSON.stringify(clip));
    rmSync(this.textFile(clip), { force: true });
  }

  /** Lines first, then titles; the words together before the words apart; then the query's own accents, saved sources
   *  and the sharper picture. */
  searchLines(query: string, limit: number): Hit[] {
    const asked = tokenize(query);
    if (!asked.length) throw new Failure("usage", "give words to look for");
    // A word is written as its characters in CJK, which must stay side by side.
    const apart = query
      .split(/\s+/)
      .map(tokenize)
      .filter((w) => w.length)
      .map((w) => `"${w.join(" ")}"`);
    const queries = [...new Set([`"${asked.join(" ")}"`, apart.join(" ")])];
    const lines = this.db.prepare(
      `select l.n, l.clip, l.at, l.text, c.meta from words w join lines l on l.n = w.rowid
       join clips c on c.id = l.clip where w.text match ? and c.usable order by rank`,
    );
    const titles = this.db.prepare(
      `select null n, c.id clip, 0.0 at, json_extract(c.meta, '$.title') text, c.meta from words w
       join clips c on c.n = -w.rowid where w.text match ? and c.usable order by rank`,
    );
    const hits: Hit[] = [];
    const taken = new Map<string, number[]>();
    for (const statement of [lines, titles])
      for (const text of queries) {
        const rows = (statement.all(text) as unknown as Row[]).map((row) => {
          const clip = JSON.parse(row.meta) as Clip;
          const exact = row.text.toLowerCase().includes(query.toLowerCase());
          return {
            ...row,
            title: clip.title,
            order: (exact ? 0 : 4) + (clip.saved ? 0 : 2) + (clip.height < 1080 ? 1 : 0),
          };
        });
        for (const { n, clip, at, title } of rows.sort((a, b) => a.order - b.order)) {
          const times = taken.get(clip) ?? [];
          if (n === null ? times.length : times.some((t) => Math.abs(at - t) < SAME_MOMENT)) continue;
          taken.set(clip, [...times, at]);
          hits.push({ clip, title, line: this.readPassage(clip, n), at: formatTime(at) });
          if (hits.length === limit) return hits;
        }
      }
    return hits;
  }

  private textFile(clip: ListedClip): string {
    return join(this.texts, `${clip.id}.vtt`);
  }

  /** The line with the one before and after it, or a clip's first lines when only its title matched. */
  private readPassage(clip: string, n: number | null): string {
    const rows =
      n === null
        ? this.db.prepare("select text from lines where clip = ? order by n limit 3").all(clip)
        : this.db
            .prepare("select text from lines where clip = ? and n between ? and ? order by n")
            .all(clip, n - 1, n + 1);
    return rows.map((row) => row.text).join(" ");
  }

  private inTransaction(work: () => void): void {
    this.db.exec("begin immediate");
    try {
      work();
      this.db.exec("commit");
    } catch (error) {
      if (this.db.isTransaction) this.db.exec("rollback");
      throw error;
    }
  }

  private indexClip(clip: Clip, cues: Cue[]): void {
    this.db.prepare("delete from words where rowid in (select n from lines where clip = ?)").run(clip.id);
    this.db.prepare("delete from words where rowid in (select -n from clips where id = ?)").run(clip.id);
    this.db.prepare("delete from lines where clip = ?").run(clip.id);
    this.db.prepare("delete from clips where id = ?").run(clip.id);
    const word = this.db.prepare("insert into words(rowid, text) values(?, ?)");
    const line = this.db.prepare("insert into lines(clip, at, text) values(?, ?, ?)");
    const row = this.db
      .prepare("insert into clips(id, meta, usable) values(?, ?, 1)")
      .run(clip.id, JSON.stringify(clip));
    word.run(-Number(row.lastInsertRowid), tokenize(clip.title).join(" ")); // titles are below zero
    for (const { start, text } of cues)
      word.run(line.run(clip.id, start, text).lastInsertRowid, tokenize(text).join(" "));
  }

  private rebuild(): void {
    this.inTransaction(() => {
      for (const table of ["words", "lines", "clips"]) this.db.exec(`drop table if exists ${table}`);
      this.db.exec("create table clips(n integer primary key, id text unique, meta text, usable int)");
      this.db.exec("create table lines(n integer primary key, clip text, at real, text text)");
      this.db.exec("create index lines_clip on lines(clip, n)");
      this.db.exec("create virtual table words using fts5(text, tokenize = 'unicode61 remove_diacritics 2')");
      for (const file of readdirSync(this.texts)
        .filter((f) => f.endsWith(".vtt"))
        .sort()) {
        const text = readFileSync(join(this.texts, file), "utf8");
        const note = /^NOTE (\{.*\})$/m.exec(text)?.[1];
        if (note) this.indexClip(JSON.parse(note) as Clip, parseSubtitles(text));
      }
      this.db.exec(`pragma user_version = ${INDEX}`);
    });
  }
}
