# Pair judge brief: compare view A and view B of one board

You compare two renders of the same Canvas board: view A and view B. The boxes, text and sections are the same in both. Only the layout differs: the wire routes, the wire ends and some box positions. You say which view has the better layout, or that they tie.

The order is random. A is not older or newer than B. Do not guess which view is which.

## What you get

The lead gives you a pair folder, `<pairs dir>/<pair>/`, and your judge name (`neon`, `sol` or `fable`).

- `a/overview.png` and `b/overview.png`: the whole board.
- `a/section-<nn>-<id>.png` and `b/section-<nn>-<id>.png`: crops of the sections at real size (1:1 world scale). Each top-level section gets one. A page frame or a section that holds only one section also gets a crop for each section inside it. The same file name in A and B shows the same section. Wires that leave a section stop at the crop edge.
- `a/tile-<r>-<c>.png` and `b/tile-<r>-<c>.png`: only on a large board with no inner sections. The 4 tiles split the board 2 by 2 at real size.
- `pair.json`: the file lists and where you write your verdict.

Open only the files in your pair folder, and this brief. Never open `key.json`, which is in the parent folder. Do not read any other file outside your pair folder: no board JSON, metrics, other verdicts or other pairs.

## How to compare

1. Look at both overviews first. Find the places where the two renders differ.
2. Open the section crops for each place that differs. Compare the same crop in A and B.
3. Score layout only. Do not score meaning, colors, text or content. They are the same in both views.
4. Check each of these faults in both views:
   - **Wire crowding**: wires that run on top of each other, or bunch at one side of a box.
   - **Bends**: wires with more turns than the path needs.
   - **Overlaps**: wires through boxes, labels on wires or boxes, chips on chips.
   - **Grid**: wire ends and runs that sit off the line of the boxes, or ends that do not line up.
   - **Gaps**: boxes or sections too close together, or long empty runs.
   - **Readability**: how fast a new viewer follows each wire from end to end.
5. Prefer the view with fewer and smaller faults. A fault that hides a wire's path weighs more than a fault that only looks untidy.
6. Call `tie` when the differences are too small to matter, or when each view wins on faults of the same weight.
7. Name the worst fault that remains in the view you prefer (in view B for a tie). Give the place: the section id, or the boxes the wire joins.

## Redraw pairs

When `pair.json` has `"redraw": true`, A and B are two independent draws of the same brief, not two renders of one board. The boxes, text, sections and positions can differ. Then:

- Score the whole layout of each view, with the same faults as above.
- Do not prefer a view for having more or fewer boxes, other names or other content. Score only how clean and easy to follow its layout is.
- Compare crops by what they show, not by file name. The two views can have different sections.

## What you write

Write one JSON file to `<pairs dir>/<pair>/verdicts/<judge>.json`. Write nothing else.

```json
{
  "judge": "sol",
  "pair": "<pair folder name>",
  "prefer": "b",
  "reasons": [
    "B: the three wires into ingest no longer share one run.",
    "B: the store wire has 2 bends, not 4."
  ],
  "worstFault": "B, section api: the auth and cache wires still cross twice above the gateway box."
}
```

- `prefer` must be `"a"`, `"b"` or `"tie"`.
- `pair` must be the pair folder name, exactly.
- `reasons`: 1 to 5 short sentences. Each sentence names the view (A or B) and one difference you saw.
- `worstFault`: one sentence.
