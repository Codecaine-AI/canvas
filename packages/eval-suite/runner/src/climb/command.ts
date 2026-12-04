/** `climb <draw | render | score | frozen | pairs | tally>`: the quality climb's round tools. */
import { Effect } from "effect";

import { InvalidInput } from "../lib/files.ts";
import { runDraw } from "./draw.ts";
import { FROZEN_USAGE, runFrozen } from "./frozen.ts";
import { runPairs, runTally } from "./pairs.ts";
import { runRender } from "./render.ts";
import { runScore } from "./score.ts";

export const climbCommand = Effect.fn("climbCommand")(function* (argv: string[]) {
  const [command, ...rest] = argv;
  if (command === "draw") return yield* runDraw(rest);
  if (command === "render") return yield* runRender(rest);
  if (command === "score") return yield* runScore(rest);
  if (command === "frozen") return yield* runFrozen(rest);
  if (command === "pairs") return yield* runPairs(rest);
  if (command === "tally") return yield* runTally(rest);
  return yield* new InvalidInput({
    message: [
      "Usage: climb draw --round <n> [--set climb|heldOut|all] [--briefs a,b] [--draws <n>] [--parallel <1-16>]",
      "climb render --round <n> [--lint-root <path>] [--view-width <px>]",
      "climb score --round <n> --stage 1|2|3",
      FROZEN_USAGE,
      "climb pairs --before <dir> --after <dir> --out <dir> [--before-sub old] [--after-sub new]",
      "climb tally --dir <pairs dir>",
    ].join(" | "),
  });
});
