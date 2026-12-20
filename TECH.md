# UML Editor: technical choices

This file holds how the app is built and why. Requirements are in [PRODUCT.md](PRODUCT.md), design in [DESIGN.md](DESIGN.md).

## Stack

| Choice | Why |
|---|---|
| **TypeScript + React 19**, bundled by **Vite** | Same stack as the sibling project graph-shift-app; React's declarative SVG suits a diagram that is a pure function of (model, positions, selection). |
| **CodeMirror 6** | Small, accessible, extensible editor; lint diagnostics and a tiny stream tokenizer for Mermaid highlighting. Its own undo history is **off**: the app's history covers text and canvas edits together. |
| **@dagrejs/dagre** | Deterministic hierarchical layout in plain JS (no WASM, no Graphviz), good for inheritance trees. |
| **Inter Variable, JetBrains Mono** via Fontsource | Self-hosted fonts: no external requests, offline, and exact text measurement. |
| **Vitest** (jsdom) and **Playwright** (installed Chrome) | Unit tests for parser, write-back and update logic; browser tests for the real build. |
| No state library, no CSS framework | The state is the open diagram's id with one undo history of `{ text, positions }`, plus the list of saved diagrams; plain CSS with custom properties is enough. |

Commands: `make dev`, `make build`, `make test`, `make e2e`, `make run` (serves the production build with the service worker).

## Source layout

```
src/
  common/     source.ts (lines, spans, front matter, header detection, Mermaid text decoding)
  uml/        class diagrams: model.ts (types), parser.ts (Mermaid → model with source spans), edits.ts (canvas edits → text, shared statement helpers)
  sequence/   sequence diagrams: model.ts, parser.ts, edits.ts, layout.ts (computed from the text), SequenceSvg.tsx
  statechart/ state diagrams: model.ts, parser.ts, edits.ts, layout.ts (boxes, frames, dagre), StateSvg.tsx  (not `state/`, which is the document state)
  gantt/      Gantt charts: dates.ts (dateFormat, durations, excluded days, axis labels and ticks; all UTC), model.ts, parser.ts (lines, then date resolution), edits.ts, layout.ts (rows, scale, ticks), GanttSvg.tsx
  layout/     metrics.ts (text measurement, box sizes), layout.ts (dagre, placement of new shapes), edges.ts (relation geometry, shared by transitions)
  canvas/     DiagramSvg.tsx (class drawing), DiagramCanvas.tsx (pan/zoom/drag/connect/in-place editing for every diagram type)
  panes/      ClassPane.tsx, SequencePane.tsx, StatePane.tsx, GanttPane.tsx (canvas mode, tools, inspectors and edits per type), shared.ts
  editor/     TextEditor.tsx (CodeMirror), mermaidLanguage.ts (highlighting)
  state/      document.ts (history, autosave and saved-diagram hook), library.ts (diagram list: names, index changes, first start), history.ts, storage.ts (localStorage)
  export/     exportDiagram.ts (SVG/PNG/text downloads)
  pwa/        sw.ts (service worker), swLogic.ts (pure, tested), autoUpdate.ts (page side)
  ui/         Inspector.tsx, SequenceInspector.tsx, StateInspector.tsx, GanttInspector.tsx, HelpDialog.tsx, shortcuts.ts (single shortcut table), icons.tsx
scripts/      check-build.mjs (post-build checks), serve.mjs (`make run`)
e2e/          app.spec.ts, modes.spec.ts (sequence and state diagrams), gantt.spec.ts, diagrams.spec.ts (saved diagrams), serve-dist.mjs (serves dist/ under /uml-editor-app/ like GitHub Pages)
```

## Diagram types

`detectDiagramKind` (`src/common/source.ts`) reads the first statement after optional front matter: `sequenceDiagram`, `stateDiagram(-v2)` and `gantt` select those types, anything else is a class diagram. `App.tsx` parses the text with the matching parser and renders that type's pane, keyed by type so switching types starts with a fresh selection. Each pane plugs a `CanvasMode` into the shared `DiagramCanvas` (what to draw, what is a hit target, which shapes are draggable, where the connect handle and in-place editors go, what a dropped connection lands on) and exposes a `PaneHandle` the app's keyboard shortcuts call (`N`, Enter, Delete, arrows, `L`, Escape). The canvas itself knows nothing about classes, messages, states or tasks.

The parsers are our own, not the `mermaid` package: the write-back needs a source span for everything it can change, the drawing must stay plain SVG for the export, and Mermaid's renderer would add a large bundle and a DOM dependency.

## Text language: why Mermaid

The text is Mermaid (`classDiagram`, `sequenceDiagram`, `stateDiagram-v2`, `gantt`), not a new language: users already know it, GitHub/GitLab render it in Markdown, and diagrams move freely between this editor and other tools. PlantUML was the alternative; it needs a Java/Graphviz server to render elsewhere and is not rendered natively by code hosts.

### Parser (`src/uml/parser.ts`)

- Line oriented like Mermaid. Each line is matched against regular expressions (with the `d` flag for match indices) for: header, `direction`, `namespace … {`, `}`, `class …` (with optional body read up to its closing `}` line), `<<x>> Name`, `note`, relation, `Name : member`, ignored styling statements.
- A line that matches nothing becomes an error diagnostic and is skipped, so the rest still renders (requirement R1.3). Unclosed bodies and namespaces are errors at the opening brace.
- Every reference to a class name, every member, stereotype, body and statement keeps its source span (`{from, to}` offsets). Classes are created on first mention, in order of appearance.
- Class names: `[\p{L}\p{N}_][\p{L}\p{N}_-]*` or backtick-quoted. Relation operator: `(<|, *, o, <, ())? (-- | ..) (|>, *, o, >, ())?`; a right-end `o` must be followed by whitespace, a quote or the line end.
- Member kind: a member containing `(` is a method. A trailing `$`/`*` (or one right after `)`) is the static/abstract classifier.
- Relation ids are `from|to|n` (n-th relation between the same ordered pair). Note ids are `note:<class>:<n>` (n-th note for that class), so editing a note's text keeps its id and position.

### Write-back (`src/uml/edits.ts`)

Canvas actions call pure functions `(text, diagram, …) → newText`. They replace only the spans involved:

- Rename replaces every name span. Names that are not plain identifiers are written with backticks.
- Members are added after the last attribute (attributes) or at the end of the body (methods), with the body's indentation; a class without a body gets one; a class only mentioned in relations gets a `class X { … }` block at the end.
- Kind changes edit the stereotype in place, insert `<<kind>>` into the body, or add a `<<kind>> Name` line after the declaration.
- Deleting removes whole lines when the statement is alone on its line; deleting a class removes its declaration, annotation lines, `Class : member` lines, relations and notes.
- Relation edits re-print only that statement (`A "1" --> "*" B : label`), keeping the class names as written. The decoration side is kept when the type changes; "Reverse" swaps ends and multiplicities.
- New statements are appended with the indentation of the last statement, before a closing Markdown fence if the text is fenced. Empty text gets a `classDiagram` header.

Unit tests (`*.test.ts`) check that each edit produces the expected text and that the result parses without errors.

### Sequence diagrams (`src/sequence/`)

- The parser keeps every participant reference, the declaration, keyword and alias spans, each message's sender, receiver and text spans, note spans, and block start, branch and `end` spans. `events` lists messages, notes, block lines and activations in text order; the layout draws one row per event. Ids are by order (`m<n>`, `n<n>`, `b<n>`); the pane re-finds a moved statement by its text so it stays selected.
- Participant ids: anything up to whitespace, `,`, `:`, `;`, `<`, `>`, `+`, `-` or `@` at the ends, as Mermaid reads them. New ids written by the app are identifiers that are not keywords.
- Reordering participants writes one declaration per participant (in the new order) where the first declaration was and removes the others, keeping each declaration's text (`actor B as Bob`). A participant added at the end gets a declaration after the last one without touching other lines.
- A message dropped at a height is inserted before the statement of the first row below the pointer; before `end`, `else`, `and` or `option` it is indented one level deeper, so it lands inside that block. Moving a message or note swaps it with its neighbor in the same block (never across a block boundary).
- Layout (`layout.ts`): head widths from the measured names; lifeline distances grow so every message text and note fits between its lifelines; activation bars from `+`/`-` and `activate`/`deactivate` (unclosed bars end at the bottom); frames span the boxes of the participants involved and enclose nested frames, laid out from the innermost. Nothing is stored; dragging a participant re-lays out with that participant at the pointer, and the drop index decides the new order.

### State diagrams (`src/statechart/`)

- Scopes: each `state X {` body is a scope; states belong to the scope of their first mention, and `[*]` becomes a separate start and end node per scope and per concurrent region, keyed `[*]start`, `X/[*]end`, `X/1/[*]start`. Trailing `%%` comments outside quotes are stripped.
- Writing back puts new statements in the right scope: the top level, or before the composite's closing `}` (opening a one-line `state X {}`). A transition goes into the innermost scope that contains both states; `[*] --> X` and `X --> [*]` go into X's scope. A choice/fork/join is declared `state X <<choice>>` at the first mention of X, as Mermaid takes the type from there.
- Positions are stored for leaf states, pseudo-states, empty composites and notes (keys as above; notes `note:<state>:<n>`). Frames are computed from their children (inner first) and have no position; a frame drag shifts all descendants. Arrange uses dagre with compound nodes (composites as clusters); transitions to a composite attach to its start node or first child for the layout. Renaming moves the position keys of the state, its notes and its `[*]` nodes.

### Gantt charts (`src/gantt/`)

- **Times** are UTC milliseconds: `2024-03-01` is midnight UTC, so dates, layout and tests never depend on the time zone or daylight saving time (the unit tests pass under `TZ=Pacific/Auckland` and `TZ=America/Los_Angeles`). Parts a `dateFormat` leaves out default to 1970-01-01 00:00 (Day.js would take today), so a time-only chart draws the same every day.
- **dateFormat** is compiled into a regular expression over the supported Day.js tokens; parsing is strict (31 February is refused) and `formatDate` writes dates back in the same format. A format with other letters outside `[...]` (`Q`, `dddd`, `Z`, …) cannot be read: one error, tasks without dates, date edits refused with a message. The finest token (day, hour, minute, second, millisecond) is the step that drags snap to and that new durations are written in.
- **Parsing** reads each line first (task data: leading tags, then 1–3 items: end; start, end; id, start, end — as Mermaid's `ganttDb`), then resolves dates in passes until nothing changes, because `after` and `until` may name later tasks. A task that depends on a task with an error stays without dates and without its own message; what is left depends on itself and is reported. A duplicate id refers to its first task (warning).
- **Excluded days** follow Mermaid's `fixTaskDates`: walking from the start through the end, each excluded day pushes the end one day; the bar is drawn to where the end was before the last excluded days. End dates are not adjusted. Writing a duration for a span (resize, keeping a length) counts only included days, so it reads back to the same end.
- **Writing back** prints a task's data again (`tags, id, start, end`), leaving its name and everything else on the line as written. A task with an id needs a written start (Mermaid reads two items as start and end), so giving an id to a task that follows the task above writes its current start date. Deleting tasks keeps the others in place: `after`/`until` drop the deleted id, and when none is left the current date or a duration is written; a task that followed a deleted task (no written start) gets its start date written. Moving with ↑/↓ swaps whole lines (keeping each line's indentation) with the neighboring task or section line; moving to another section writes the start date, so the bar stays where it was.
- **Layout** (`layout.ts`): rows in text order (sections without tasks keep an empty row), a scale of `max(1000px / range, 2px per day)`, kept fixed while dragging so the chart does not rescale under the pointer. Task keys are `t<n>`, section keys `s<n>`, and the grip at a bar's end is its own draggable rect `end:t<n>` (the pane maps a press on it to the task's selection), so `DiagramCanvas` needed no change for resizing. Auto ticks take the finest interval whose labels do not overlap and are not finer than what `axisFormat` shows; multi-day and sub-day steps count from the chart's first day, weeks from `weekday`, months from the 1st.

## Layout and rendering

- **Box sizes** come from text measured with a 2D canvas context in the diagram font (`measureTextWidth`); `main.tsx` waits up to 1.5s for the fonts before the first render so sizes are right.
- **Positions** are top-left corners keyed by class name, state key or note id, stored next to the text but never in it. Sequence diagrams and Gantt charts have none.
  - No positions at all → dagre layout. Relations are ranked so generalization/whole–part parents come first; labeled relations get a dagre edge label so there is room for the label.
  - Some positions → each new shape tries spots around a connected, placed shape (below, right, left, above, in widening rings) and else to the right of everything, avoiding overlaps.
  - When one class disappears and one appears in the same edit (typing a rename), the new name inherits the position (and its notes' positions).
  - Positions of deleted shapes are kept (so retyping finds the old place) until there are more than 100 stale ones.
- **Relations** (and state transitions) are straight lines between the box borders (ray–rectangle clipping; circles and diamonds for state pseudo-states), fanned 18px apart when parallel, loops for self-relations (one cubic Bézier per box corner; the label is placed from the curve's point at t = ½ and the label's measured width). End decorations are explicit polygons (not SVG markers) so they survive in any SVG consumer.
- **Shortcuts** live in one table (`src/ui/shortcuts.ts`) used by the window keydown handler and the help dialog. Diagram-scope shortcuts are skipped in text fields, and Enter/arrows/Backspace are skipped on focused buttons and links.
- **Palette sync:** the light `--uml-*` values in `src/styles.css` and `EXPORT_PALETTE` in `src/export/exportDiagram.ts` must stay equal.
- **Icons:** sources in `public/icons/*.svg`, PNGs rendered with `make icons` (rsvg-convert).
- **Drawing** (`DiagramSvg.tsx`, `SequenceSvg.tsx`, `StateSvg.tsx`, `GanttSvg.tsx`) uses `style` with CSS variables (`--uml-*`) so the canvas follows the theme. Elements only needed for interaction (hit areas, selection outline, connect handle) carry `data-ui`.

## Undo and persistence

- `useDocument` keeps a `History<{ text, positions }>` (max 200 steps). Discrete edits push; typing within 1.2s of the previous keystroke replaces the present (one step per burst). Positions for new shapes are filled in as part of the same snapshot.
- localStorage keys (versioned, so a later format can migrate):
  - `uml-editor:diagrams:v1` `{ activeId, entries: [{ id, name, renamed, kind, updatedAt }] }`: the list. `activeId` is the diagram to open on the next start.
  - `uml-editor:diagram:<id>` `{ text, positions }`: one key per diagram, so an autosave writes only the diagram that changed (and a full store fails for one write, not all). Ids are `<time base 36>-<8 random hex>`.
  - `uml-editor:view:v1` `{ x, y, zoom }` (the open diagram's view; other diagrams keep theirs in memory while the page is open, otherwise they fit), `uml-editor:ui:v1` `{ editorWidth }`.
  - `uml-editor:doc:v1` `{ text, positions }`: the single diagram of earlier versions. `openLibrary` moves it into the list on the first start and removes it only when the new diagram key and the index were both written.
- Saving: 250ms after a change, on `pagehide`, before the update reload, and synchronously before switching, creating or opening. A diagram is written only if its snapshot changed since its last save. `useDocument` keeps the open diagram's id and its history in **one** state object (`Session`), and every save uses the id of the snapshot it writes, so a pending autosave can never write one diagram's text under another's id. Diagrams deleted in this page are never written again.
- Index changes are read-modify-write: `updateIndex` applies the change to the index as stored now (another tab may have added or deleted diagrams), falling back to the in-memory copy if storage cannot be read. A `storage` event refreshes the list when another tab changes it. On start the index is reconciled with the stored `uml-editor:diagram:*` keys: entries without a diagram are dropped, diagrams without an entry get one.
- Undo histories of diagrams opened in this page are kept in a `Map` by id; switching back reuses one if the stored text still matches. The pane and the text editor are keyed by diagram id (and type), so selection and in-place edits never carry over to another diagram.
- Write errors (private mode, quota) are reported once through `onSaveFailed` (a toast); the app keeps working in memory.

## Export

- SVG: clone the canvas's `[data-diagram]` group, remove `[data-ui]` elements and `class`/`data-*`/`aria-*`/`role`/`tabindex` attributes, measure with `getBBox()` in an off-screen SVG, add a 20px margin and a white background, replace `var(--uml-*)` with the light export palette, embed Inter (Latin, ~48 KB) as a base64 `@font-face`.
- PNG: draw that SVG into a canvas at 2× and encode with `toBlob`. The embedded font makes the PNG identical to the SVG.
- File names: `<first-class>-diagram`, `<title>-diagram` (sequence; else `sequence-diagram`), `<first-state>-diagram` (state) or `<title>-diagram` (Gantt; else `gantt-chart`), with `.svg|png|mmd`. The SVG `<title>` names the diagram type ("UML class diagram", …, "Gantt chart", which is no UML).

## PWA, caching and updates (Cloudflare-safe)

This layer is shared with graph-shift-app (`src/pwa/*`, `vite.config.ts`, `scripts/check-build.mjs`).

- **Build id:** `<UTC timestamp>-<git short sha + random>` (sortable). Vite injects it into `index.html` (`<meta name="app-version">`), the JS bundle (`__APP_VERSION__`), `sw.js` and `version.json` (which also lists every file to precache).
- **Hashed assets:** every JS, CSS and font file in `assets/` has a content hash in its name, so a CDN can cache them forever and old and new builds never collide. `index.html` uses relative paths (`base: "./"`) so the app works under `/uml-editor-app/`.
- **Service worker** (`sw.js`, built separately with the precache list injected):
  - Install fetches every file of its own build into a fresh cache `uml-editor-<version>`. `index.html` is fetched with a cache-buster and `cache: "no-store"` and accepted only if its `app-version` equals the worker's version; stale copies are retried with backoff, and if the CDN never serves the right one the install fails and the old worker keeps serving a consistent set. Unhashed files (manifest, icons) are fetched with a cache-buster.
  - Navigations are answered with the cached shell of the worker's own build, so HTML and bundles always match. `version.json` and `sw.js` bypass the worker.
  - The first install activates immediately; later ones wait in `waiting` until the user clicks "Update and reload" (`SKIP_WAITING` → `controllerchange` → reload). Old caches are deleted on activation.
- **Page side** (`autoUpdate.ts`): fetches `version.json?t=<now>` with `cache: "no-store"` on start, on focus/visibility, when coming online, every 15 minutes (at most once a minute) and from "Check for updates". A strictly newer version registers `sw.js?v=<version>` with `updateViaCache: "none"`; the new URL bypasses any edge-cached `sw.js`. Older or equal versions (a stale `version.json`) never do anything, so there are no downgrades. The page never re-registers an existing registration with its own (possibly older) version.
- **Stale HTML guard:** an inline script in `index.html` reloads once with a cache-buster if a cached page references bundles that no longer exist.
- **Build check** (`scripts/check-build.mjs`, part of `npm run build`): every asset hashed; one version in `index.html`, `version.json` and `sw.js`; the precache list equals the files in `dist/`; no runtime references to external hosts (only the help links to github.com and mermaid.js.org).

## Tests

- `npm test` (Vitest): the four parsers (including the examples of the Mermaid documentation), Gantt date formats, durations, excluded days, axis labels and ticks, Gantt layout, write-back round trips for all four types, service-worker decisions (stale shells, no downgrades, cache cleanup), the diagram list (names, migration, a broken or partial index, failed writes, other tabs) and `useDocument` (switching before the autosave, per-diagram undo, deleting, failed saves).
- `npm run test:e2e` (Playwright, installed Chrome, after `npm run build`): the build is served under `/uml-editor-app/`; tests cover rendering, typing with errors, every canvas edit's write-back (class, sequence, state and Gantt: dragging a bar and its end, the connect handle, renaming, arrow keys, adding and deleting), dragging and persistence, "New" for each type, saved diagrams (switching, reload, rename, delete, open file, migration from the single diagram), SVG/PNG/text downloads, offline reload, the update flow (a copy of `dist/` is rewritten to a newer version while the app runs; the app must offer the update, apply it and keep the diagram), and the phone layout.

## Deployment

`.github/workflows/deploy.yml` runs on pushes to `main`: `npm ci`, `npm test`, `npm run build`, then uploads `dist/` with `actions/upload-pages-artifact` and deploys with `actions/deploy-pages`. In the repository settings, **Pages → Source** must be **GitHub Actions**.
