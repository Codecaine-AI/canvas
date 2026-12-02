/** Public import surface for the layout session, its helpers, and directly tested tools. */
export {
  emitSessionEvent,
  type LayoutSession,
} from "./session";

export {
  boardStateSnapshot,
  draftWithPageFrame,
  syncSessionRequests,
  userRequestsSnapshot,
  wreckedDocumentError,
} from "./snapshots/context";

export {
  describePatchOperation,
} from "./apply-ops";

export {
  boardDiffBlock,
} from "./perception/perception";

export {
  describeSessionView,
} from "./perception/view-log";

export {
  toolAnnotate,
  toolDescribeBoard,
  toolFinalize,
  toolLook,
  toolResolveRequest,
} from "./tools";

export { vocabularyContactSheet } from "./perception/contact-sheet";

