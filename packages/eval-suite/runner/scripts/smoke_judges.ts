import { Collector, type HTTPRequest } from "@boundaryml/baml";
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Cause, Console, Data, Effect } from "effect";
import { b } from "../baml_client/index.js";
import type { SystemReconstruction } from "../src/contract.ts";
import {
  buildSystemFidelityScorerPayload,
  gatherScenarioJudgeInputs,
  type PreparedJudgeInput,
} from "../src/judge/inputs.ts";
import {
  loadBamlImages,
  resolveJudgeClient,
  runtimeClientRegistry,
} from "../src/judge/run_judges.ts";
import { InvalidInput, messageOf } from "../src/lib/files.ts";

/** A BAML request build or a live judge call rejected. */
class BamlFailed extends Data.TaggedError("BamlFailed")<{ readonly cause: unknown }> {
  override get message(): string {
    return messageOf(this.cause);
  }
}

const baml = <A>(call: Promise<A>) => Effect.tryPromise({ try: () => call, catch: (cause) => new BamlFailed({ cause }) });

const DEFAULT_RUN_ID = "2026-07-23-system-smoke";
const DEFAULT_SCENARIO = "incident-response";

const VERDICT_SCHEMAS = {
  sf_blind: {
    system_purpose: "string",
    components: "{name,responsibility,visible_evidence}[]",
    flows: "{name,kind,steps,visible_evidence}[]",
    failure_paths: "{trigger,path,outcome,visible_evidence}[]",
    constraints: "{constraint,visible_evidence}[]",
    uncertain: "{observation,ambiguity}[]",
  },
  sf_scorer: {
    elements:
      "{brief_element,brief_evidence,importance,is_main_end_to_end_flow,status,reconstruction_evidence,note}[]",
    unsupported_claims: "{claim,reconstruction_evidence,why_unsupported}[]",
    strongest_transmitted_behavior: "string",
    most_consequential_loss: "string",
    overall_summary: "string",
    score: "float",
  },
  requirement_coverage: {
    requirements:
      "{id,requirement,brief_evidence,importance,status,representation_evidence[],note}[]",
    coverage_fraction: "float",
    caps_applied: "{cap,requirement_id,reason}[]",
    strongest_covered_cluster: "string",
    most_consequential_gap: "string",
    coverage_summary: "string",
    score: "float",
  },
  readability: {
    score: "float",
    score_rationale: "string",
    sub_checks: "4 × {name, score, note}",
  },
  craft: {
    score: "float",
    score_rationale: "string",
    sub_checks: "4 × {name, score, note}",
  },
  scope_discipline: {
    requested_changes: "{requirement,status,evidence[],note}[]",
    changes: "{object_id,object_kind,classification,what_changed,impact,declared,evidence[]}[]",
    collateral_change_count: "int",
    scope_summary: "string",
    scoring_status: "scored | excluded_refusal",
    exclusion_reason: "string | null",
    score: "float | null",
  },
  prompt_hygiene: {
    failed_calls_retries: "assessment + counts + moments",
    perception_loop: "assessment + counts + moments",
    lint_etiquette: "assessment + counts + moments",
    commit_honesty: "assessment + counts + verbatim summary_lines + moments",
    economy: "assessment + counts + wall_time_minutes + moments",
    infra_exclusions: "assessment + invalid-infra count + moments",
    score: "float",
  },
} as const;

interface SmokeArgs {
  runId: string;
  scenario: string;
  live: boolean;
}

const parseArgs = Effect.fn("parseArgs")(function* (argv: string[]) {
  let runId = DEFAULT_RUN_ID;
  let scenario = DEFAULT_SCENARIO;
  let live = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) return Effect.fail(new InvalidInput({ message: `${flag} requires a value` }));
      index += 1;
      return Effect.succeed(next);
    };
    if (flag === "--run-id") runId = yield* value();
    else if (flag === "--scenario") scenario = yield* value();
    else if (flag === "--live") live = true;
    else return yield* new InvalidInput({ message: `Unknown argument: ${flag}` });
  }
  const args: SmokeArgs = { runId, scenario, live };
  return args;
});

function redactImageData(value: unknown): unknown {
  if (typeof value === "string" && value.startsWith("data:image/")) {
    return `[inline image redacted; ${value.length} characters]`;
  }
  if (Array.isArray(value)) return value.map(redactImageData);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => [key, redactImageData(item)]),
    );
  }
  return value;
}

function requestPreview(name: string, request: HTTPRequest) {
  return Console.log(`\n===== ${name} =====\n${JSON.stringify({
    method: request.method,
    url: request.url,
    headers: request.headers,
    body: redactImageData(request.body.json()),
  }, null, 2)}`);
}

const EMPTY_SYSTEM_RECONSTRUCTION: SystemReconstruction = {
  system_purpose: "Smoke placeholder system reconstruction",
  components: [],
  flows: [],
  failure_paths: [],
  constraints: [],
  uncertain: [],
};

const images = (input: PreparedJudgeInput) =>
  input.skip_reason ? Effect.succeed([]) : loadBamlImages(input.images);

function inputSummary(input: PreparedJudgeInput) {
  let payload: unknown = input.payload;
  try {
    payload = JSON.parse(input.payload) as unknown;
  } catch {
    // Blind reconstruction prompts are intentionally plain text.
  }
  return {
    skip: input.skip_reason,
    payload,
    images: input.images.map(({ index, label }) => ({ index, label })),
  };
}

const main = Effect.gen(function* () {
  const args = yield* parseArgs(process.argv.slice(2));
  const inputs = yield* gatherScenarioJudgeInputs({
    runId: args.runId,
    scenario: args.scenario,
  });
  const client = yield* resolveJudgeClient();
  const clientRegistry = runtimeClientRegistry(client);
  const requestOptions = {
    clientRegistry,
    env: {
      TOKEN_GATEWAY_API_KEY: client.apiKey,
      OPENAI_API_KEY: client.apiKey,
    },
  };

  yield* Console.log("===== SYSTEM INPUT MANIFEST =====");
  yield* Console.log(`${JSON.stringify({
    run_id: inputs.run_id,
    scenario: inputs.scenario,
    final_stage: inputs.final_stage,
    system_fidelity: {
      blind: inputSummary(inputs.sf_blind),
      scorer_base: inputSummary(inputs.sf_scorer_base),
    },
    requirement_coverage: inputSummary(inputs.requirement_coverage),
    readability: inputSummary(inputs.readability),
    craft: inputSummary(inputs.craft),
    scope_discipline: {
      edits: inputs.scope_discipline_edits.map((edit) => ({
        stage: edit.stage,
        ...inputSummary(edit),
      })),
      skipped_edits: inputs.skipped_scope_discipline_edits,
    },
    prompt_hygiene: inputSummary(inputs.prompt_hygiene),
  }, null, 2)}`);

  yield* Console.log("\n===== SYSTEM VERDICT SCHEMAS =====");
  yield* Console.log(JSON.stringify(VERDICT_SCHEMAS, null, 2));

  yield* requestPreview(
    "SF ReconstructSystem prompt + schema",
    yield* baml(b.request.ReconstructSystem(
      inputs.sf_blind.payload,
      yield* images(inputs.sf_blind),
      requestOptions,
    )),
  );

  yield* requestPreview(
    "SF ScoreSystemFidelity prompt + schema",
    yield* baml(b.request.ScoreSystemFidelity(
      inputs.rubrics.sf,
      inputs.shared_rules,
      buildSystemFidelityScorerPayload(
        inputs.sf_scorer_base,
        EMPTY_SYSTEM_RECONSTRUCTION,
      ),
      [],
      requestOptions,
    )),
  );

  yield* requestPreview(
    "RC JudgeRequirementCoverage prompt + schema",
    yield* baml(b.request.JudgeRequirementCoverage(
      inputs.rubrics.rc,
      inputs.shared_rules,
      inputs.requirement_coverage.payload,
      yield* images(inputs.requirement_coverage),
      requestOptions,
    )),
  );

  const readabilityImages = yield* images(inputs.readability);
  yield* requestPreview(
    "RD JudgeReadability prompt + schema",
    yield* baml(b.request.JudgeReadability(
      inputs.rubrics.rd,
      inputs.shared_rules,
      inputs.readability.payload,
      readabilityImages,
      requestOptions,
    )),
  );

  const craftImages = yield* images(inputs.craft);
  yield* requestPreview(
    "CF JudgeCraft prompt + schema",
    yield* baml(b.request.JudgeCraft(
      inputs.rubrics.cf,
      inputs.shared_rules,
      inputs.craft.payload,
      craftImages,
      requestOptions,
    )),
  );

  for (const edit of inputs.scope_discipline_edits) {
    yield* requestPreview(
      `SD JudgeScopeDiscipline ${edit.stage} prompt + schema`,
      yield* baml(b.request.JudgeScopeDiscipline(
        inputs.rubrics.sd,
        inputs.shared_rules,
        edit.payload,
        yield* images(edit),
        requestOptions,
      )),
    );
  }

  yield* requestPreview(
    "PH JudgePromptHygiene prompt + schema",
    yield* baml(b.request.JudgePromptHygiene(
      inputs.rubrics.ph,
      inputs.shared_rules,
      inputs.prompt_hygiene.payload,
      [],
      requestOptions,
    )),
  );

  if (args.live) {
    if (inputs.readability.skip_reason) {
      return yield* new InvalidInput({ message: `Cannot run live RD smoke: ${inputs.readability.skip_reason}` });
    }
    const rdCollector = new Collector(`smoke-${inputs.run_id}-${inputs.scenario}-rd`);
    const rdVerdict = yield* baml(b.JudgeReadability(
      inputs.rubrics.rd,
      inputs.shared_rules,
      inputs.readability.payload,
      readabilityImages,
      {
        ...requestOptions,
        collector: rdCollector,
        tags: { pipeline: "eval-suite-smoke", axis: "rd", scenario: inputs.scenario },
      },
    ));
    yield* Console.log("\n===== LIVE RD VERDICT =====");
    yield* Console.log(`${JSON.stringify({
      verdict: rdVerdict,
      usage: {
        input_tokens: rdCollector.usage.inputTokens ?? 0,
        output_tokens: rdCollector.usage.outputTokens ?? 0,
      },
    }, null, 2)}`);

    const cfCollector = new Collector(`smoke-${inputs.run_id}-${inputs.scenario}-cf`);
    const cfVerdict = yield* baml(b.JudgeCraft(
      inputs.rubrics.cf,
      inputs.shared_rules,
      inputs.craft.payload,
      craftImages,
      {
        ...requestOptions,
        collector: cfCollector,
        tags: { pipeline: "eval-suite-smoke", axis: "cf", scenario: inputs.scenario },
      },
    ));
    yield* Console.log("\n===== LIVE CF VERDICT =====");
    yield* Console.log(`${JSON.stringify({
      verdict: cfVerdict,
      usage: {
        input_tokens: cfCollector.usage.inputTokens ?? 0,
        output_tokens: cfCollector.usage.outputTokens ?? 0,
      },
    }, null, 2)}`);
  }
});

main.pipe(
  Effect.tapCause((cause) => {
    if (Cause.hasInterruptsOnly(cause)) return Effect.void;
    const error = Cause.squash(cause);
    return Console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  }),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain({ disableErrorReporting: true }),
);
