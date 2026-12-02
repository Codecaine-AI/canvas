/**
 * The one mount entry for React hosts (wave 4). `CanvasMount` embeds one
 * Effect UI view of the canvas package in a React tree with no wrapper
 * element: React renders only an empty <template> anchor, the view mounts
 * into the anchor's parent, and its nodes stay right after the anchor, so host
 * CSS that selects the view's root as a child still matches. It passes new
 * props without a remount, maps the view's events to the host's callback, and
 * unmounts the view, with all its listeners, fibers and timers, when React
 * unmounts it. Props cross as Schema-encoded data.
 *
 * The React component the canvas package exported before the flip
 * (`InteractiveCanvasViewer`) is a thin wrapper in this folder, so React hosts
 * keep their imports. Wave 5 deletes this folder when the last React host
 * flips.
 */
import { Layer } from "effect";
import { useId, useLayoutEffect, useRef } from "react";

import { mountView, type MountableView, type MountedView } from "./mountView";

export interface CanvasMountProps<Props, Encoded, Events, R> {
  /** The view to mount. Changing it remounts. */
  readonly view: MountableView<Props, Encoded, Events, R>;
  /** The view's props, Schema-encoded. Pass the same object while nothing changed. */
  readonly props: Encoded;
  /** The view's events, in emission order. */
  readonly onEvent?: ((event: Events) => void) | undefined;
  /** The services the view needs from the host, built once per mount. */
  readonly layer: Layer.Layer<R>;
}

/** React's own nodes carry its fiber key. The view's nodes do not. */
const fromReact = (node: Node) => Object.keys(node).some((key) => key.startsWith("__reactFiber"));

/** One mount's place in its parent: its anchor, and the view's top-level nodes. */
type Placement = { readonly anchor: HTMLTemplateElement; readonly nodes: Set<Node> };

/**
 * What keeps the views of one parent element in place. Several mounts can
 * share a parent (two viewers side by side), so the parent has ONE observer:
 * an observer per mount would move the other mounts' nodes, and the two
 * would undo each other forever.
 */
type Placer = {
  readonly placements: Placement[];
  /** Nodes in the parent that belong to nobody here: the host put them there itself. */
  readonly foreign: WeakSet<Node>;
  readonly observer: MutationObserver;
};

const placers = new WeakMap<Element, Placer>();

const isClaimed = (placer: Placer, node: Node) => placer.placements.some((placement) => placement.nodes.has(node));

/** The parent's children that no mount, React or the host owns yet. */
const unclaimed = (parent: Element, placer: Placer) =>
  [...parent.childNodes].filter((node) => !fromReact(node) && !placer.foreign.has(node) && !isClaimed(placer, node));

/** Moves every view's nodes right after its anchor, in their order. A node already in place is left alone. */
const place = (parent: Element, placer: Placer) => {
  const children = [...parent.childNodes];
  for (const placement of placer.placements) {
    let at: ChildNode = placement.anchor;
    for (const node of children) {
      if (!placement.nodes.has(node)) continue;
      if (at.nextSibling !== node) at.after(node);
      at = node as ChildNode;
    }
  }
};

const placerOf = (parent: Element): Placer => {
  const known = placers.get(parent);
  if (known) return known;
  const placer: Placer = {
    placements: [],
    foreign: new WeakSet(),
    observer: new MutationObserver((records) => {
      // A view that drew a new root gets the node that came for the one it lost.
      const lost = new Set<Placement>();
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (node.parentNode === parent) continue;
          for (const placement of placer.placements) if (placement.nodes.delete(node)) lost.add(placement);
        }
      }
      const added = unclaimed(parent, placer);
      if (added.length > 0) {
        // Otherwise the view that has drawn nothing yet: mounts start in order.
        const owner =
          placer.placements.find((placement) => lost.has(placement)) ??
          placer.placements.find((placement) => placement.nodes.size === 0);
        for (const node of added) {
          if (owner) owner.nodes.add(node);
          else placer.foreign.add(node);
        }
      }
      place(parent, placer);
    }),
  };
  placer.observer.observe(parent, { childList: true });
  placers.set(parent, placer);
  return placer;
};

/**
 * Starts placing one mount. Call `claim` right after the view mounted: the
 * view draws its root during the mount call, so every node that appeared in
 * the parent since `keepAfter` is its own. Returns the stop function too.
 */
const keepAfter = (anchor: HTMLTemplateElement, parent: Element) => {
  const placer = placerOf(parent);
  // What is here before the view mounts, and is not React's or another view's, is the host's own.
  for (const node of unclaimed(parent, placer)) placer.foreign.add(node);
  const placement: Placement = { anchor, nodes: new Set() };
  placer.placements.push(placement);
  return {
    claim: () => {
      for (const node of unclaimed(parent, placer)) placement.nodes.add(node);
      place(parent, placer);
    },
    stop: () => {
      placer.placements.splice(placer.placements.indexOf(placement), 1);
      if (placer.placements.length > 0) return;
      placer.observer.disconnect();
      placers.delete(parent);
    },
  };
};

export function CanvasMount<Props, Encoded, Events, R>({
  view,
  props,
  onEvent,
  layer,
}: CanvasMountProps<Props, Encoded, Events, R>) {
  const anchor = useRef<HTMLTemplateElement>(null);
  const mounted = useRef<MountedView<Encoded> | null>(null);
  const latest = useRef({ props, onEvent, layer });
  latest.current = { props, onEvent, layer };
  const key = useId();

  useLayoutEffect(() => {
    const element = anchor.current?.parentElement ?? null;
    if (anchor.current === null || element === null) return;
    const placing = keepAfter(anchor.current, element);
    const handle = mountView(element, view, latest.current.props, {
      key: `CanvasMount${key}`,
      layer: latest.current.layer,
      onEmit: (event) => latest.current.onEvent?.(event),
      onInvalidProps: (message) => {
        console.error(`CanvasMount: the props do not decode: ${message}`);
      },
    });
    mounted.current = handle;
    placing.claim();
    return () => {
      placing.stop();
      mounted.current = null;
      void handle.dispose();
    };
  }, [view, key]);

  useLayoutEffect(() => {
    mounted.current?.update(props);
  }, [props]);

  return <template ref={anchor} data-canvas-mount="" />;
}
