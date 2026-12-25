import type { CanvasConnectionEndpoint } from "./schema/connections";

function sameEndpointPosition(
  a: CanvasConnectionEndpoint["position"],
  b: CanvasConnectionEndpoint["position"],
): boolean {
  if (!a || !b) return !a && !b;
  return a[0] === b[0] && a[1] === b[1];
}

export function endpointChanged(
  previous: CanvasConnectionEndpoint,
  next: CanvasConnectionEndpoint,
): boolean {
  return (
    next.objectId !== previous.objectId ||
    next.rowId !== previous.rowId ||
    next.anchor !== previous.anchor ||
    !sameEndpointPosition(next.position, previous.position)
  );
}
