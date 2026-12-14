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
| No state library, no CSS framework | The state is one undo history of `{ text, positions }`; plain CSS with custom properties is enough. |

Commands: `make dev`, `make build`, `make test`, `make e2e`, `make run` (serves the production build with the service worker).

## Source layout

```
src/
  uml/        model.ts (types), parser.ts (Mermaid → model with source spans), edits.ts (canvas edits → text)
  layout/     metrics.ts (text measurement, box sizes), layout.ts (dagre, placement of new shapes), edges.ts (relation geometry)
  canvas/     DiagramSvg.tsx (pure drawing), DiagramCanvas.tsx (pan/zoom/drag/connect/in-place editing)
  editor/     TextEditor.tsx (CodeMirror), mermaidLanguage.ts (highlighting)
  state/      document.ts (history + autosave hook), history.ts, storage.ts (localStorage)
  export/     exportDiagram.ts (SVG/PNG/text downloads)
  pwa/        sw.ts (service worker), swLogic.ts (pure, tested), autoUpdate.ts (page side)
  ui/         Inspector.tsx, HelpDialog.tsx, shortcuts.ts (single shortcut table), icons.tsx
scripts/      check-build.mjs (post-build checks), serve.mjs (`make run`)
e2e/          app.spec.ts, serve-dist.mjs (serves dist/ under /uml-editor-app/ like GitHub Pages)
```

## Text language: why Mermaid

The text is the Mermaid `classDiagram` subset, not a new language: users already know it, GitHub/GitLab render it in Markdown, and diagrams move freely between this editor and other tools. PlantUML was the alternative; it needs a Java/Graphviz server to render elsewhere and is not rendered natively by code hosts.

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

## Layout and rendering

- **Box sizes** come from text measured with a 2D canvas context in the diagram font (`measureTextWidth`); `main.tsx` waits up to 1.5s for the fonts before the first render so sizes are right.
- **Positions** are top-left corners keyed by class name or note id, stored next to the text but never in it.
  - No positions at all → dagre layout. Relations are ranked so generalization/whole–part parents come first; labeled relations get a dagre edge label so there is room for the label.
  - Some positions → each new shape tries spots around a connected, placed shape (below, right, left, above, in widening rings) and else to the right of everything, avoiding overlaps.
  - When one class disappears and one appears in the same edit (typing a rename), the new name inherits the position (and its notes' positions).
  - Positions of deleted shapes are kept (so retyping finds the old place) until there are more than 100 stale ones.
- **Relations** are straight lines between the box borders (ray–rectangle clipping), fanned 18px apart when parallel, loops for self-relations. End decorations are explicit polygons (not SVG markers) so they survive in any SVG consumer.
- **Shortcuts** live in one table (`src/ui/shortcuts.ts`) used by the window keydown handler and the help dialog. Diagram-scope shortcuts are skipped in text fields, and Enter/arrows/Backspace are skipped on focused buttons and links.
- **Palette sync:** the light `--uml-*` values in `src/styles.css` and `EXPORT_PALETTE` in `src/export/exportDiagram.ts` must stay equal.
- **Icons:** sources in `public/icons/*.svg`, PNGs rendered with `make icons` (rsvg-convert).
- **Drawing** (`DiagramSvg.tsx`) uses `style` with CSS variables (`--uml-*`) so the canvas follows the theme. Elements only needed for interaction (hit areas, selection outline, connect handle) carry `data-ui`.

## Undo and persistence

- `useDocument` keeps a `History<{ text, positions }>` (max 200 steps). Discrete edits push; typing within 1.2s of the previous keystroke replaces the present (one step per burst). Positions for new shapes are filled in as part of the same snapshot.
- localStorage keys: `uml-editor:doc:v1` `{ text, positions }` (saved 250ms after a change and on `pagehide`), `uml-editor:view:v1` `{ x, y, zoom }`, `uml-editor:ui:v1` `{ editorWidth }`. Versioned keys allow migrations later. Storage errors (private mode, quota) are ignored; the app keeps working in memory.

## Export

- SVG: clone the canvas's `[data-diagram]` group, remove `[data-ui]` elements and `class`/`data-*`/`aria-*`/`role`/`tabindex` attributes, measure with `getBBox()` in an off-screen SVG, add a 20px margin and a white background, replace `var(--uml-*)` with the light export palette, embed Inter (Latin, ~48 KB) as a base64 `@font-face`.
- PNG: draw that SVG into a canvas at 2× and encode with `toBlob`. The embedded font makes the PNG identical to the SVG.
- File names: `<first-class>-diagram.svg|png|mmd`.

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

- `npm test` (Vitest): parser, write-back round trips, service-worker decisions (stale shells, no downgrades, cache cleanup).
- `npm run test:e2e` (Playwright, installed Chrome, after `npm run build`): the build is served under `/uml-editor-app/`; tests cover rendering, typing with errors, every canvas edit's write-back, dragging and persistence, SVG/PNG/text downloads, offline reload, the update flow (a copy of `dist/` is rewritten to a newer version while the app runs; the app must offer the update, apply it and keep the diagram), and the phone layout.

## Deployment

`.github/workflows/deploy.yml` runs on pushes to `main`: `npm ci`, `npm test`, `npm run build`, then uploads `dist/` with `actions/upload-pages-artifact` and deploys with `actions/deploy-pages`. In the repository settings, **Pages → Source** must be **GitHub Actions**.
