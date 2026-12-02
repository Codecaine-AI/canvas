import type { Html } from "@effect/ui/html";
import {
  containerColorOf,
  objectDefFor,
  renderShapeFor,
  type ObjectNode,
  type ObjectRenderArgs,
} from "../objects/object-def";
import { ObjectShell, ObjectSlotText } from "../objects/object-shell";
import { CENTER_TEXT_SLOT } from "../objects/text-slots";

/**
 * Registry-driven object view (RESTRUCTURE.md step 4, mass conversion
 * complete): every object kind renders through its ObjectDef — `section` by
 * type, everything else by effective render shape. The generic fallback below
 * only fires for a render shape with no registered def (today that is solely
 * an explicit `style.shape: "section"` on a non-section object, which always
 * rendered the plain default trim), reproducing the old default branch:
 * base className and the default center text slot.
 *
 * Returns the object's outer `<button>` builder; a caller that lists objects
 * keys it (`ObjectShape(h, args).key(object.id)`). The view carries no
 * pointer handlers: the stage input mount resolves hits from its `data-*`
 * attributes.
 */
export const ObjectShape = <M>(h: Html.H<M>, args: ObjectRenderArgs): ObjectNode<M> => {
  const def = objectDefFor(args.object);
  if (def) return def.render(h, args);
  return GenericObjectShape(h, args);
};

const GenericObjectShape = <M>(h: Html.H<M>, args: ObjectRenderArgs): ObjectNode<M> => {
  const { object, hideText } = args;
  return ObjectShell(h, {
    object,
    renderShape: renderShapeFor(object),
    className: "interactive-canvas-object",
    selected: args.selected,
    changed: args.changed,
    dropTarget: args.dropTarget,
    editable: args.editable,
    canvasStyle: args.style,
    container: containerColorOf(args, object.id),
  }).children(!hideText && ObjectSlotText(h, { object, slot: CENTER_TEXT_SLOT, canvasStyle: args.style }));
};
