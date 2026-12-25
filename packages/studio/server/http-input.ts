import { Data, Effect, Schema } from "effect";

/** A request an API cannot read: its body, its JSON, its shape, or its URL. Answered 400 with the message. */
export class BadRequest extends Data.TaggedError("BadRequest")<{ readonly message: string }> {}

export const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

/** JSON text as an unknown value. */
export const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** decodeURIComponent as an Effect: a malformed escape is a bad request. */
export const decodeSegment = (segment: string) =>
  Effect.try({
    try: () => decodeURIComponent(segment),
    catch: (cause) => new BadRequest({ message: errorMessage(cause) }),
  });
