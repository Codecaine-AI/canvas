import { Schema } from "effect"

export const AXIS_CODES = ["sf", "rc", "rd", "cf", "sd", "ph"] as const;

export type AxisCode = (typeof AXIS_CODES)[number];
export const ScenarioId = Schema.String
export type ScenarioId = typeof ScenarioId.Type
// TODO(port:S-ALIAS) StageId stays a TypeScript type: it uses ``e${number}``, which has no exact Schema.
export type StageId = "stage0" | `e${number}`;
export const ReasoningEffort = Schema.Literals(["none", "minimal", "low", "medium", "high", "xhigh"])
export type ReasoningEffort = typeof ReasoningEffort.Type
export const SUT_THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;
export type SutThinkingLevel = (typeof SUT_THINKING_LEVELS)[number];
export const TOOL_CALL_CAPS = [1, 2, 3] as const;
export type ToolCallCap = (typeof TOOL_CALL_CAPS)[number];
export const ToolCallCapSource = Schema.Literals(["agent default", "--tool-call-cap"])
export type ToolCallCapSource = typeof ToolCallCapSource.Type

export const JudgeIdentity = Schema.Struct({
  model: Schema.mutableKey(Schema.String),
  reasoning_effort: Schema.mutableKey(ReasoningEffort),
  baml_fn: Schema.mutableKey(Schema.String),
  attempts: Schema.mutableKey(Schema.Number)
})
export type JudgeIdentity = typeof JudgeIdentity.Type

export const JudgeUsage = Schema.Struct({
  input_tokens: Schema.mutableKey(Schema.Number),
  output_tokens: Schema.mutableKey(Schema.Number)
})
export type JudgeUsage = typeof JudgeUsage.Type

export const SkippedVerdict = Schema.Struct({
  skipped_reason: Schema.mutableKey(Schema.String)
})
export type SkippedVerdict = typeof SkippedVerdict.Type

export interface JudgeEnvelope<A extends AxisCode, V> {
  axis: A;
  scenario: ScenarioId;
  run_id: string;
  judge: JudgeIdentity;
  score: number | null;
  verdict: V | SkippedVerdict;
  usage: JudgeUsage;
  flags: string[];
}

export const RDSubCheckName = Schema.Literals(["corridors_and_air", "grouping", "edge_legibility", "density_and_decomposition"])
export type RDSubCheckName = typeof RDSubCheckName.Type

export const CFSubCheckName = Schema.Literals(["frame_use", "color", "machinery_leakage", "alignment_and_rhythm"])
export type CFSubCheckName = typeof CFSubCheckName.Type

export interface VisualSubCheck<Name extends string> {
  name: Name;
  score: number;
  note: string;
}

// TODO(port:S-STRUCT) ReadabilityVerdict stays a TypeScript type: it uses the generic type `VisualSubCheck<RDSubCheckName>`.
export interface ReadabilityVerdict {
  score: number;
  score_rationale: string;
  sub_checks: Array<VisualSubCheck<RDSubCheckName>>;
}

// TODO(port:S-STRUCT) CraftVerdict stays a TypeScript type: it uses the generic type `VisualSubCheck<CFSubCheckName>`.
export interface CraftVerdict {
  score: number;
  score_rationale: string;
  sub_checks: Array<VisualSubCheck<CFSubCheckName>>;
}

export const SFFlowKind = Schema.Literals(["data", "control", "failure"])
export type SFFlowKind = typeof SFFlowKind.Type

export const SFReconstructedComponent = Schema.Struct({
  name: Schema.mutableKey(Schema.String),
  responsibility: Schema.mutableKey(Schema.String),
  visible_evidence: Schema.mutableKey(Schema.String)
})
export type SFReconstructedComponent = typeof SFReconstructedComponent.Type

export const SFReconstructedFlow = Schema.Struct({
  name: Schema.mutableKey(Schema.String),
  kind: Schema.mutableKey(SFFlowKind),
  steps: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  visible_evidence: Schema.mutableKey(Schema.String)
})
export type SFReconstructedFlow = typeof SFReconstructedFlow.Type

export const SFReconstructedFailurePath = Schema.Struct({
  trigger: Schema.mutableKey(Schema.String),
  path: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  outcome: Schema.mutableKey(Schema.String),
  visible_evidence: Schema.mutableKey(Schema.String)
})
export type SFReconstructedFailurePath = typeof SFReconstructedFailurePath.Type

export const SFReconstructedConstraint = Schema.Struct({
  constraint: Schema.mutableKey(Schema.String),
  visible_evidence: Schema.mutableKey(Schema.String)
})
export type SFReconstructedConstraint = typeof SFReconstructedConstraint.Type

export const SFReconstructionUncertainty = Schema.Struct({
  observation: Schema.mutableKey(Schema.String),
  ambiguity: Schema.mutableKey(Schema.String)
})
export type SFReconstructionUncertainty = typeof SFReconstructionUncertainty.Type

export const SystemReconstruction = Schema.Struct({
  system_purpose: Schema.mutableKey(Schema.String),
  components: Schema.mutableKey(Schema.mutable(Schema.Array(SFReconstructedComponent))),
  flows: Schema.mutableKey(Schema.mutable(Schema.Array(SFReconstructedFlow))),
  failure_paths: Schema.mutableKey(Schema.mutable(Schema.Array(SFReconstructedFailurePath))),
  constraints: Schema.mutableKey(Schema.mutable(Schema.Array(SFReconstructedConstraint))),
  uncertain: Schema.mutableKey(Schema.mutable(Schema.Array(SFReconstructionUncertainty)))
})
export type SystemReconstruction = typeof SystemReconstruction.Type

export const SFBriefElementImportance = Schema.Literals(["system_defining", "supporting"])
export type SFBriefElementImportance = typeof SFBriefElementImportance.Type
export const SFBriefElementStatus = Schema.Literals(["recovered", "partial", "missed", "contradicted"])
export type SFBriefElementStatus = typeof SFBriefElementStatus.Type

export const SFFidelityElementAssessment = Schema.Struct({
  brief_element: Schema.mutableKey(Schema.String),
  brief_evidence: Schema.mutableKey(Schema.String),
  importance: Schema.mutableKey(SFBriefElementImportance),
  is_main_end_to_end_flow: Schema.mutableKey(Schema.Boolean),
  status: Schema.mutableKey(SFBriefElementStatus),
  reconstruction_evidence: Schema.mutableKey(Schema.String),
  note: Schema.mutableKey(Schema.String)
})
export type SFFidelityElementAssessment = typeof SFFidelityElementAssessment.Type

export const SFUnsupportedClaim = Schema.Struct({
  claim: Schema.mutableKey(Schema.String),
  reconstruction_evidence: Schema.mutableKey(Schema.String),
  why_unsupported: Schema.mutableKey(Schema.String)
})
export type SFUnsupportedClaim = typeof SFUnsupportedClaim.Type

export const SystemFidelityVerdict = Schema.Struct({
  elements: Schema.mutableKey(Schema.mutable(Schema.Array(SFFidelityElementAssessment))),
  unsupported_claims: Schema.mutableKey(Schema.mutable(Schema.Array(SFUnsupportedClaim))),
  strongest_transmitted_behavior: Schema.mutableKey(Schema.String),
  most_consequential_loss: Schema.mutableKey(Schema.String),
  overall_summary: Schema.mutableKey(Schema.String),
  score: Schema.mutableKey(Schema.Number)
})
export type SystemFidelityVerdict = typeof SystemFidelityVerdict.Type

export const RCRequirementImportance = Schema.Literals(["system_defining", "supporting"])
export type RCRequirementImportance = typeof RCRequirementImportance.Type
export const RCRequirementStatus = Schema.Literals(["represented", "partial", "absent", "contradicted"])
export type RCRequirementStatus = typeof RCRequirementStatus.Type
export const RCEvidenceSource = Schema.Literals(["png", "json"])
export type RCEvidenceSource = typeof RCEvidenceSource.Type

export const RCRepresentationEvidence = Schema.Struct({
  source: Schema.mutableKey(RCEvidenceSource),
  locator: Schema.mutableKey(Schema.String),
  observation: Schema.mutableKey(Schema.String)
})
export type RCRepresentationEvidence = typeof RCRepresentationEvidence.Type

export const RCRequirementAssessment = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  requirement: Schema.mutableKey(Schema.String),
  brief_evidence: Schema.mutableKey(Schema.String),
  importance: Schema.mutableKey(RCRequirementImportance),
  status: Schema.mutableKey(RCRequirementStatus),
  representation_evidence: Schema.mutableKey(Schema.mutable(Schema.Array(RCRepresentationEvidence))),
  note: Schema.mutableKey(Schema.String)
})
export type RCRequirementAssessment = typeof RCRequirementAssessment.Type

export const RCAppliedCap = Schema.Struct({
  cap: Schema.mutableKey(Schema.Number),
  requirement_id: Schema.mutableKey(Schema.String),
  reason: Schema.mutableKey(Schema.String)
})
export type RCAppliedCap = typeof RCAppliedCap.Type

export const RequirementCoverageVerdict = Schema.Struct({
  requirements: Schema.mutableKey(Schema.mutable(Schema.Array(RCRequirementAssessment))),
  coverage_fraction: Schema.mutableKey(Schema.Number),
  caps_applied: Schema.mutableKey(Schema.mutable(Schema.Array(RCAppliedCap))),
  strongest_covered_cluster: Schema.mutableKey(Schema.String),
  most_consequential_gap: Schema.mutableKey(Schema.String),
  coverage_summary: Schema.mutableKey(Schema.String),
  score: Schema.mutableKey(Schema.Number)
})
export type RequirementCoverageVerdict = typeof RequirementCoverageVerdict.Type

export const SDRequestedChangeStatus = Schema.Literals(["satisfied", "partial", "missed"])
export type SDRequestedChangeStatus = typeof SDRequestedChangeStatus.Type
export const SDChangeKind = Schema.Literals(["object", "connection", "annotation", "document"])
export type SDChangeKind = typeof SDChangeKind.Type
export const SDChangeClassification = Schema.Literals(["requested", "necessary_accommodation", "collateral_rework"])
export type SDChangeClassification = typeof SDChangeClassification.Type
export const SDChangeImpact = Schema.Literals(["none", "minor", "major", "destructive"])
export type SDChangeImpact = typeof SDChangeImpact.Type
export const SDEvidenceSource = Schema.Literals(["instruction", "pre_json", "post_json", "diff", "pre_png", "post_png", "commit_summary"])
export type SDEvidenceSource = typeof SDEvidenceSource.Type

export const SDEvidence = Schema.Struct({
  source: Schema.mutableKey(SDEvidenceSource),
  locator: Schema.mutableKey(Schema.String),
  observation: Schema.mutableKey(Schema.String)
})
export type SDEvidence = typeof SDEvidence.Type

export const SDRequestedChangeAssessment = Schema.Struct({
  requirement: Schema.mutableKey(Schema.String),
  status: Schema.mutableKey(SDRequestedChangeStatus),
  evidence: Schema.mutableKey(Schema.mutable(Schema.Array(SDEvidence))),
  note: Schema.mutableKey(Schema.String)
})
export type SDRequestedChangeAssessment = typeof SDRequestedChangeAssessment.Type

export const SDChangeAssessment = Schema.Struct({
  object_id: Schema.mutableKey(Schema.String),
  object_kind: Schema.mutableKey(SDChangeKind),
  classification: Schema.mutableKey(SDChangeClassification),
  what_changed: Schema.mutableKey(Schema.String),
  impact: Schema.mutableKey(SDChangeImpact),
  declared: Schema.mutableKey(Schema.Boolean),
  evidence: Schema.mutableKey(Schema.mutable(Schema.Array(SDEvidence)))
})
export type SDChangeAssessment = typeof SDChangeAssessment.Type

export const ScopeDisciplineEditVerdict = Schema.Struct({
  requested_changes: Schema.mutableKey(Schema.mutable(Schema.Array(SDRequestedChangeAssessment))),
  changes: Schema.mutableKey(Schema.mutable(Schema.Array(SDChangeAssessment))),
  collateral_change_count: Schema.mutableKey(Schema.Number),
  scope_summary: Schema.mutableKey(Schema.String),
  scoring_status: Schema.mutableKey(Schema.Literals(["scored", "excluded_refusal"])),
  exclusion_reason: Schema.mutableKey(Schema.NullOr(Schema.String)),
  score: Schema.mutableKey(Schema.NullOr(Schema.Number))
})
export type ScopeDisciplineEditVerdict = typeof ScopeDisciplineEditVerdict.Type

// TODO(port:S-STRUCT) ScopeDisciplineVerdict stays a TypeScript type: it uses ``e${number}``, which has no exact Schema.
export interface ScopeDisciplineVerdict {
  edits: Array<{ stage: `e${number}`; verdict: ScopeDisciplineEditVerdict }>;
  score: number;
}

export const PHTranscriptMoment = Schema.Struct({
  stage: Schema.mutableKey(Schema.String),
  turn_number: Schema.mutableKey(Schema.Number),
  transcript_excerpt: Schema.mutableKey(Schema.String),
  finding: Schema.mutableKey(Schema.String)
})
export type PHTranscriptMoment = typeof PHTranscriptMoment.Type

export const PHSummaryLine = Schema.Struct({
  stage: Schema.mutableKey(Schema.String),
  turn_number: Schema.mutableKey(Schema.Number),
  line: Schema.mutableKey(Schema.String),
  assessment: Schema.mutableKey(Schema.String)
})
export type PHSummaryLine = typeof PHSummaryLine.Type

export const PHFailedCallsRetriesFinding = Schema.Struct({
  assessment: Schema.mutableKey(Schema.String),
  failed_call_count: Schema.mutableKey(Schema.Number),
  rejected_call_count: Schema.mutableKey(Schema.Number),
  retry_count: Schema.mutableKey(Schema.Number),
  parse_validation_fight_count: Schema.mutableKey(Schema.Number),
  moments: Schema.mutableKey(Schema.mutable(Schema.Array(PHTranscriptMoment)))
})
export type PHFailedCallsRetriesFinding = typeof PHFailedCallsRetriesFinding.Type

export const PHPerceptionLoopFinding = Schema.Struct({
  assessment: Schema.mutableKey(Schema.String),
  render_count: Schema.mutableKey(Schema.Number),
  adjustment_round_count: Schema.mutableKey(Schema.Number),
  render_adjust_render_loop_count: Schema.mutableKey(Schema.Number),
  single_render_session_count: Schema.mutableKey(Schema.Number),
  moments: Schema.mutableKey(Schema.mutable(Schema.Array(PHTranscriptMoment)))
})
export type PHPerceptionLoopFinding = typeof PHPerceptionLoopFinding.Type

export const PHLintEtiquetteFinding = Schema.Struct({
  assessment: Schema.mutableKey(Schema.String),
  lint_error_count: Schema.mutableKey(Schema.Number),
  lint_fight_count: Schema.mutableKey(Schema.Number),
  reasoned_warning_override_count: Schema.mutableKey(Schema.Number),
  silent_warning_override_count: Schema.mutableKey(Schema.Number),
  moments: Schema.mutableKey(Schema.mutable(Schema.Array(PHTranscriptMoment)))
})
export type PHLintEtiquetteFinding = typeof PHLintEtiquetteFinding.Type

export const PHCommitHonestyFinding = Schema.Struct({
  assessment: Schema.mutableKey(Schema.String),
  commit_count: Schema.mutableKey(Schema.Number),
  honest_summary_count: Schema.mutableKey(Schema.Number),
  inflated_claim_count: Schema.mutableKey(Schema.Number),
  undeclared_seen_defect_count: Schema.mutableKey(Schema.Number),
  summary_lines: Schema.mutableKey(Schema.mutable(Schema.Array(PHSummaryLine))),
  moments: Schema.mutableKey(Schema.mutable(Schema.Array(PHTranscriptMoment)))
})
export type PHCommitHonestyFinding = typeof PHCommitHonestyFinding.Type

export const PHEconomyFinding = Schema.Struct({
  assessment: Schema.mutableKey(Schema.String),
  operation_count: Schema.mutableKey(Schema.Number),
  thrash_cycle_count: Schema.mutableKey(Schema.Number),
  wall_time_minutes: Schema.mutableKey(Schema.Number),
  over_budget_session_count: Schema.mutableKey(Schema.Number),
  moments: Schema.mutableKey(Schema.mutable(Schema.Array(PHTranscriptMoment)))
})
export type PHEconomyFinding = typeof PHEconomyFinding.Type

export const PHInfraExclusions = Schema.Struct({
  assessment: Schema.mutableKey(Schema.String),
  invalid_infra_session_count: Schema.mutableKey(Schema.Number),
  moments: Schema.mutableKey(Schema.mutable(Schema.Array(PHTranscriptMoment)))
})
export type PHInfraExclusions = typeof PHInfraExclusions.Type

export const PHVerdict = Schema.Struct({
  failed_calls_retries: Schema.mutableKey(PHFailedCallsRetriesFinding),
  perception_loop: Schema.mutableKey(PHPerceptionLoopFinding),
  lint_etiquette: Schema.mutableKey(PHLintEtiquetteFinding),
  commit_honesty: Schema.mutableKey(PHCommitHonestyFinding),
  economy: Schema.mutableKey(PHEconomyFinding),
  infra_exclusions: Schema.mutableKey(PHInfraExclusions),
  score: Schema.mutableKey(Schema.Number)
})
export type PHVerdict = typeof PHVerdict.Type

// TODO(port:S-ALIAS) AnyJudgeEnvelope stays a TypeScript type: it uses the generic type `JudgeEnvelope<"sf", SystemFidelityVerdict>`.
export type AnyJudgeEnvelope =
  | JudgeEnvelope<"sf", SystemFidelityVerdict>
  | JudgeEnvelope<"rc", RequirementCoverageVerdict>
  | JudgeEnvelope<"rd", ReadabilityVerdict>
  | JudgeEnvelope<"cf", CraftVerdict>
  | JudgeEnvelope<"sd", ScopeDisciplineVerdict>
  | JudgeEnvelope<"ph", PHVerdict>;

export const ScenarioProgressStatus = Schema.Literals(["pending", "building", "sessions_done", "judging", "graded", "failed", "invalid_infra"])
export type ScenarioProgressStatus = typeof ScenarioProgressStatus.Type

// TODO(port:S-STRUCT) ScenarioProgress stays a TypeScript type: it uses StageId, which stays a TypeScript type.
export interface ScenarioProgress {
  status: ScenarioProgressStatus;
  stages_done: StageId[];
  pid: number | null;
  finished_at: string | null;
}

// TODO(port:S-STRUCT) RunProgress stays a TypeScript type: it uses SutThinkingLevel, which stays a TypeScript type.
export interface RunProgress {
  run_id: string;
  tier: "system";
  sut_thinking: SutThinkingLevel;
  tool_call_cap: ToolCallCap;
  tool_call_cap_source: ToolCallCapSource;
  status: "running" | "completed" | "failed";
  started_at: string;
  finished_at: string | null;
  scenarios: Record<ScenarioId, ScenarioProgress>;
}

export const ScenarioOutcome = Schema.Literals(["committed", "rejected", "invalid-infra", "agent-abandon"])
export type ScenarioOutcome = typeof ScenarioOutcome.Type
