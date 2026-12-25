/** What the caller does next:
 *  - `usage`  correct the command
 *  - `clip`   take the next clip: this one cannot be had
 *  - `setup`  stop: the machine, the network or the site needs attention
 *  - `bug`    report it */
export type FailureCode = "usage" | "clip" | "setup" | "bug";

/** An expected failure, told to the caller as it is. */
export class Failure extends Error {
  readonly code: FailureCode;
  readonly hint: string | undefined;

  constructor(code: FailureCode, message: string, hint?: string) {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

/** Whether `error` is a `Failure` with this code. */
export function isFailure(error: unknown, code: FailureCode): error is Failure {
  return error instanceof Failure && error.code === code;
}

/** How programs say that the disk is full. yt-dlp does not name it when it cannot unpack itself or join a video. */
export const DISK_FULL =
  /No space left|quota|ENOSPC|EDQUOT|disk is full|disk I\/O error|Failed to extract entry|Postprocessing:/i;

export function diskFailure(message: string): Failure {
  return new Failure("setup", message, "free some disk space");
}

/** What went wrong, with the cause that `fetch` keeps apart. */
export function describeError(error: unknown): string {
  const { message, cause } = error as Error;
  return cause instanceof Error ? `${message}: ${cause.message}` : message;
}
