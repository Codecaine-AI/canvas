/** `climb <draw | render | score>`: the quality climb's round tools. */
import { Effect } from "effect";

import { InvalidInput } from "../lib/files.ts";
import { runDraw } from "./draw.ts";
import { runRender } from "./render.ts";
import { runScore } from "./score.ts";

export const climbCommand = Effect.fn("climbCommand")(function* (argv: string[]) {
  const [command, ...rest] = argv;
  if (command === "draw") return yield* runDraw(rest);
  if (command === "render") return yield* runRender(rest);
  if (command === "score") return yield* runScore(rest);
  return yield* new InvalidInput({
    message: "Usage: climb draw --round <n> [--set climb|heldOut|all] [--briefs a,b] | climb render --round <n> [--lint-root <path>] [--view-width <px>] | climb score --round <n> --stage 1|2|3",
  });
});
