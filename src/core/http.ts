/** What filmbox reads from the network itself; videos are yt-dlp's to fetch. */

import type { z } from "zod";
import { describeError, Failure } from "./failure.ts";

const PATIENCE = 20_000; // milliseconds for a page to arrive

export async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(PATIENCE) }).catch((error: unknown) => {
    throw new Failure("setup", `${new URL(url).host}: ${describeError(error)}`, "check the network");
  });
  if (!response.ok) throw new Failure("clip", `HTTP ${response.status} for ${url}`);
  return response.text();
}

/** The JSON at `url`, which must have the shape a provider was written for. */
export async function fetchJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const text = await fetchText(url);
  try {
    return schema.parse(JSON.parse(text));
  } catch (error) {
    console.error(error);
    const { host } = new URL(url);
    throw new Failure("setup", `${host} answers in a new form`, "its provider needs an update; report it");
  }
}

/** The file at `url`, which filmbox needs for itself; `what` names it when it cannot be had. */
export async function fetchBytes(url: string, what: string): Promise<Buffer> {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new Failure("setup", `${what} could not be fetched: ${describeError(error)}`, "check the network");
  }
}
