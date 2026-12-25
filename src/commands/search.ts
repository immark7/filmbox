/** `search film`: finds a film by its name on every provider at once. */

import { setTimeout as wait } from "node:timers/promises";
import { describeError, Failure } from "../core/failure.ts";
import type { Provider } from "../providers/provider.ts";

const PATIENCE = 30; // seconds for one provider to answer

/** Up to `limit` films of each provider, in the order of the providers, and the providers that gave no answer. */
export async function searchFilms(providers: Provider[], title: string, limit: number) {
  const failed: string[] = [];
  const asked = providers.filter((provider) => provider.searchFilms);
  const found = await Promise.all(
    asked.map(async (provider) => {
      try {
        const films = await withTimeout(provider.searchFilms!(title, limit));
        return films.map(({ title, url }) => ({ provider: provider.name, title, url }));
      } catch (error) {
        console.error(`${provider.name}: ${describeError(error)}`);
        failed.push(provider.name);
        return [];
      }
    }),
  );
  if (failed.length === asked.length)
    throw new Failure("setup", "no provider answered", "check the network; the reasons are on stderr");
  return { found: found.flat(), failed };
}

function withTimeout<T>(answer: Promise<T>): Promise<T> {
  const late = wait(PATIENCE * 1000, undefined, { ref: false }).then(() => {
    throw new Error(`no answer in ${PATIENCE} s`);
  });
  return Promise.race([answer, late]);
}
