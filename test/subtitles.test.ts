import assert from "node:assert/strict";
import { test } from "node:test";
import { isFailure } from "../src/core/failure.ts";
import { cutCues, formatTime, parseSubtitles, parseTime } from "../src/core/subtitles.ts";

test("times are read in every form a person or a file writes", () => {
  assert.equal(parseTime("75"), 75);
  assert.equal(parseTime("1:15"), 75);
  assert.equal(parseTime("1:01:15.5"), 3675.5);
  assert.equal(parseTime("00:01:15,500"), 75.5);
  for (const wrong of ["", "abc", "-5", "1:2:3:4"])
    assert.throws(
      () => parseTime(wrong),
      (error) => isFailure(error, "usage"),
    );
});

test("a printed time is one that is read back", () => {
  for (const time of [0, 59, 60, 372, 3600, 7018]) assert.equal(parseTime(formatTime(time)), time);
});

test("WebVTT and SRT give the same cues, without tags and empty lines", () => {
  const cues = [{ start: 1, end: 2.5, text: "Xin lỗi em" }];
  assert.deepEqual(
    parseSubtitles("WEBVTT\n\n00:01.000 --> 00:02.500 align:start\n<c>Xin lỗi</c>\nem\n\n00:03.000 --> 00:04.000\n \n"),
    cues,
  );
  assert.deepEqual(parseSubtitles("1\r\n00:00:01,000 --> 00:00:02,500\r\nXin lỗi\r\nem\r\n"), cues);
});

test("a section keeps the cues it touches, on its own clock", () => {
  const cues = [
    { start: 0, end: 10, text: "before" },
    { start: 8, end: 12, text: "at the start" },
    { start: 13, end: 14, text: "inside" },
    { start: 19, end: 25, text: "at the end" },
    { start: 20, end: 22, text: "after" },
  ];
  assert.deepEqual(cutCues(cues, [10, 20]), [
    { start: 0, end: 2, text: "at the start" },
    { start: 3, end: 4, text: "inside" },
    { start: 9, end: 10, text: "at the end" },
  ]);
});
