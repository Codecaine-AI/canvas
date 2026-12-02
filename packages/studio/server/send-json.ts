import { createReadStream } from "node:fs";
import type { ServerResponse } from "node:http";
import { Cause, Effect } from "effect";

export function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(`${JSON.stringify(payload)}\n`);
}

type HeaderList = ReadonlyArray<readonly [name: string, value: string | number]>;

/**
 * What a handler answers, as data: the runner writes it. Headers are set in
 * list order. A `file` body streams from disk; when the read fails before
 * any byte went out, `onError` answers instead, else the socket is destroyed.
 */
export type HttpReply =
  | { readonly status: number; readonly headers: HeaderList; readonly body?: string }
  | { readonly status: number; readonly headers: HeaderList; readonly file: string; readonly onError: HttpReply };

/** sendJson as a reply: `headers` go first, then the JSON content type. */
export function jsonReply(status: number, payload: unknown, headers: HeaderList = []): HttpReply {
  return {
    status,
    headers: [...headers, ["content-type", "application/json; charset=utf-8"]],
    body: `${JSON.stringify(payload)}\n`,
  };
}

export function writeReply(res: ServerResponse, reply: HttpReply): void {
  res.statusCode = reply.status;
  for (const [name, value] of reply.headers) res.setHeader(name, value);
  if ("file" in reply) {
    createReadStream(reply.file)
      .on("error", () => {
        if (!res.headersSent) writeReply(res, reply.onError);
        else res.destroy();
      })
      .pipe(res);
    return;
  }
  if (reply.body === undefined) res.end();
  else res.end(reply.body);
}

/**
 * The one runner of a Connect-style middleware: runs `program` and writes its
 * reply. Any failure, typed or not, answers 400 with the error's message —
 * what the API has always answered for a request it could not handle.
 */
export function runMiddleware(res: ServerResponse, program: Effect.Effect<HttpReply, Error>): void {
  Effect.runFork(
    program.pipe(
      Effect.catchCause((cause) => {
        const error = Cause.squash(cause);
        return Effect.succeed(jsonReply(400, { error: error instanceof Error ? error.message : "Bad request." }));
      }),
      Effect.flatMap((reply) => Effect.sync(() => writeReply(res, reply))),
    ),
  );
}
