import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import type { Clip } from "../src/core/clip.ts";
import { Library } from "../src/core/library.ts";

const folders: string[] = [];
let library: Library;

beforeEach(() => {
  const folder = mkdtempSync(join(tmpdir(), "filmbox-test-"));
  folders.push(folder);
  process.env.FILMBOX_HOME = folder;
  library = new Library();
});

after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

const clip = (id: string, title = id): Clip => ({
  id,
  url: `https://site.test/${id}`,
  title,
  channel: null,
  duration: 600,
  height: 1080,
  saved: false,
});

const cue = (start: number, text: string) => ({ start, end: start + 2, text });
const found = (query: string, limit = 20) => library.searchLines(query, limit).map((hit) => [hit.clip, hit.at]);

test("a line is found with or without its accents, at its time", () => {
  library.addClip(clip("a"), [cue(5, "Chào em"), cue(372, "Anh đã hối hận rồi")]);
  assert.deepEqual(found("hối hận"), [["a", "6:12"]]);
  assert.deepEqual(found("da hoi han"), [["a", "6:12"]]);
  assert.deepEqual(found("không có"), []);
});

test("words of a language without spaces are found inside a sentence", () => {
  library.addClip(clip("zh"), [cue(60, "我真的很后悔啊")]);
  assert.deepEqual(found("后悔"), [["zh", "1:00"]]);
  assert.deepEqual(found("悔后"), []);
});

test("a line comes before a title, and the limit holds", () => {
  library.addClip(clip("title", "Hối hận muộn màng"), [cue(5, "Chào em")]);
  library.addClip(clip("line"), [cue(30, "anh hối hận")]);
  assert.deepEqual(
    found("hối hận").map(([id]) => id),
    ["line", "title"],
  );
  assert.equal(found("hối hận", 1).length, 1);
});

test("a dropped clip is not found, and not read again", () => {
  library.addClip(clip("a"), [cue(5, "hối hận")]);
  library.dropClip(clip("a"));
  assert.deepEqual(found("hối hận"), []);
  assert.equal(library.getClip("a"), undefined);
  assert.ok(library.knownIds().has("a"));
});

test("the index is rebuilt from the texts when it is gone", () => {
  library.addClip(clip("a"), [cue(5, "hối hận")]);
  for (const end of ["", "-wal", "-shm"]) rmSync(join(folders.at(-1)!, `library.db${end}`), { force: true });
  library = new Library();
  assert.deepEqual(found("hối hận"), [["a", "0:05"]]);
  assert.equal(library.getClip("a")?.height, 1080);
});

test("a saved source is kept once, with its language and words", () => {
  const source = { url: "https://site.test/c", lang: "vi", match: "chia tay, hối hận" };
  library.saveSource(source);
  library.saveSource(source);
  assert.deepEqual(library.sources(), [source]);
});
