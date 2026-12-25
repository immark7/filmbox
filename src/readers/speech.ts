/** Hears what is said in a video, with Whisper. */

import { Failure } from "../core/failure.ts";
import { readSound } from "../core/ffmpeg.ts";
import { dataDir } from "../core/storage.ts";
import type { Cue } from "../core/subtitles.ts";

const PACKAGE = "@huggingface/transformers"; // optional: about 300 MB
const START_TOKEN = 50258; // Whisper's start token; the token it writes next is the language it hears

/** The speech heard by Whisper on the CPU, in about two thirds of the sound's length. */
export async function readSpeech(video: string): Promise<Cue[]> {
  const whisper = await import(PACKAGE).catch(() => {
    throw new Failure(
      "clip",
      "it has no captions and no subtitles on the picture",
      `to read speech: npm i -g ${PACKAGE}`,
    );
  });
  whisper.env.cacheDir = dataDir("models");
  const hear = await whisper.pipeline("automatic-speech-recognition", "onnx-community/whisper-small", { dtype: "q8" });
  const sound = await readSound(video);
  const start = new whisper.Tensor("int64", BigInt64Array.from([BigInt(START_TOKEN)]), [1, 1]);
  const inputs = await hear.processor(sound.subarray(0, 30 * 16000));
  const [heard] = (await hear.model.generate({ ...inputs, decoder_input_ids: start, max_new_tokens: 1 })).tolist();
  const language = hear.tokenizer.decode([heard.at(-1)]).replace(/[<|>]/g, "");
  const options = { return_timestamps: true, chunk_length_s: 30, language, task: "transcribe" };
  const { chunks } = (await hear(sound, options)) as { chunks: { timestamp: [number, number | null]; text: string }[] };
  return chunks
    .map(({ timestamp: [from, to], text }) => ({ start: from, end: to ?? sound.length / 16000, text: text.trim() }))
    .filter((cue) => cue.text);
}
