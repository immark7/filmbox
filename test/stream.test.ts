import assert from "node:assert/strict";
import { test } from "node:test";
import { parseParts, toPlaylist } from "../src/providers/utils/stream.ts";

const PLAYLIST = "https://site.test/film/hls/index.m3u8";

const FILM = `#EXTM3U
#EXT-X-TARGETDURATION:6
#EXTINF:3.0,
one.ts
#EXT-X-DISCONTINUITY
#EXTINF:2.5,
banner/two.ts
#EXT-X-DISCONTINUITY
#EXT-X-KEY:METHOD=NONE
#EXTINF:30,
/v9/ads/first.ts
#EXTINF:5,
https://ads.test/second.ts
#EXT-X-DISCONTINUITY
#EXTINF:4.0,
three.ts
#EXT-X-ENDLIST
`;

test("an advertisement is left out and takes no time", () => {
  const parts = parseParts(FILM, PLAYLIST);
  assert.deepEqual(
    parts.map(({ lines, start, seconds }) => [lines.at(-1), start, seconds]),
    [
      ["https://site.test/film/hls/one.ts", 0, 3],
      ["https://site.test/film/hls/banner/two.ts", 3, 2.5],
      ["https://site.test/film/hls/three.ts", 5.5, 4],
    ],
  );
});

test("parts that all come from another server are the video", () => {
  const parts = parseParts("#EXTINF:3,\nhttps://cdn.test/a.ts\n#EXTINF:3,\nhttps://cdn.test/b.ts\n", PLAYLIST);
  assert.equal(parts.length, 2);
});

test("a key keeps its place, with a full url", () => {
  const text = '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\r\n#EXTINF:3,\r\na.ts\r\n';
  assert.deepEqual(parseParts(text, PLAYLIST)[0]?.lines, [
    '#EXT-X-KEY:METHOD=AES-128,URI="https://site.test/film/hls/key.bin"',
    "#EXTINF:3,",
    "https://site.test/film/hls/a.ts",
  ]);
});

test("a written playlist reads back the same", () => {
  const parts = parseParts(FILM, PLAYLIST);
  assert.deepEqual(parseParts(toPlaylist(parts), PLAYLIST), parts);
});
