# UML Editor: product requirements

This file holds **what** the app must do and for whom. How it looks and feels is in [DESIGN.md](DESIGN.md); how it is built is in [TECH.md](TECH.md). Keep all three up to date when behavior changes.

## Users and purpose

Software developers, students and architects who need a UML class, sequence or state diagram, or a Gantt chart of a project plan: for a design discussion, documentation, a README, a slide or an exam. They want to write the model quickly as text (and keep that text in version control), but also want to point, drag and click when that is faster, and finally download a good-looking picture.

Success: a diagram someone is happy to show to others, made in minutes, without an account, a server or an install step, and readable by other tools because the text is standard Mermaid.

## Principles

1. **The text is the source of truth for content.** Classes, members, relations, participants, messages, states, transitions, tasks, dates and notes live in the text. The visual editor changes the text surgically; it keeps comments, blank lines and formatting of everything it does not touch.
2. **Layout is the user's, not the text's.** Positions are never written into the text. What the user placed stays where it is until they ask for an automatic arrangement. (Sequence diagrams and Gantt charts are the exception: their layout *is* the order and the dates in the text, so moving something there reorders statements or changes dates.)
3. **Nothing leaves the browser.** No backend, no upload, no analytics, no runtime network requests other than the app's own update check.
4. **Never lose work.** Autosave, undo for every change, and updates that keep the current diagram.

## Requirements

### R1. Split editor

- R1.1 The left side is a text editor with the diagram's specification; the right side is a visual (WYSIWYG) editor showing the rendered diagram.
- R1.2 Typing in the text updates the diagram immediately.
- R1.3 A line the parser cannot read is marked as an error in the text (with a message), and the rest of the diagram keeps rendering.
- R1.4 The split between the two sides can be resized; the size is remembered.
- R1.5 On narrow screens (phones), text and diagram are two tabs instead of side by side.

### R2. Text language

- R2.0 The diagram type comes from the header line: `classDiagram` (class diagram), `sequenceDiagram` (R10), `stateDiagram` / `stateDiagram-v2` (R11) or `gantt` (R12). Text without a known header is a class diagram. The type is never stored separately; changing the header changes the mode.
- R2.1 The language is **Mermaid** (`classDiagram`, `sequenceDiagram`, `stateDiagram-v2`, `gantt`), so text written here renders on GitHub, GitLab and in other Mermaid tools, and Mermaid text from elsewhere opens here.
- R2.2 Supported: classes (with optional body, label `["…"]`, generics `~T~`, backtick names), stereotypes (`<<interface>>`, `<<abstract>>`, `<<enumeration>>`, any other), attributes and methods with visibility (`+ - # ~`), static (`$`) and abstract (`*`) classifiers, members written as `Class : member`, all relation operators (`<|--`, `*--`, `o--`, `-->`, `..>`, `..|>`, `--`, `..`, reversed and two-way forms, lollipop `()`), multiplicities (`"1"`, `"*"`), relation labels, `note` and `note for Class`, `direction TB|BT|LR|RL`, `namespace` blocks (classes are drawn, the namespace frame is not), `%%` comments, Markdown ```` ```mermaid ```` fences.
- R2.3 Styling statements (`style`, `classDef`, `cssClass`, `click`, `link`, `callback`) are kept in the text but not drawn; the editor shows a warning on them.
- R2.4 A missing `classDiagram` header is a warning, not an error.

### R3. Visual editing (class diagrams; R10, R11 and R12 for the other types)

Each of these changes the text (R3.1–R3.8) and is one undo step:

- R3.1 Add a class (toolbar button, `N`, or double-click empty space). Its name is then edited in place.
- R3.2 Rename a class (double-click its name, or the inspector). Every mention in the text is renamed. Duplicate and invalid names are refused with a message.
- R3.3 Change a class's kind: class, abstract, interface, enumeration.
- R3.4 Add, edit and delete attributes and methods (double-click a member to edit it; double-click below the members to add one; or use the inspector). Clearing a member's text deletes it.
- R3.5 Connect two classes by dragging the connect handle of the selected class onto another class (creates an association). Dropping on empty space creates a new class there, connected to the first. The inspector can also add a relation of any type to a new or existing class.
- R3.6 Change a relation's type (association, inheritance, realization, composition, aggregation, dependency, link, dashed link), its multiplicities and its label; reverse its direction.
- R3.7 Add, edit and delete notes, either free or attached to a class.
- R3.8 Delete a class (with its relations, member lines and notes), a relation or a note.

These change only the layout and are **not** written to the text:

- R3.9 Drag classes and notes; move the selected one with the arrow keys.
- R3.10 Pan and zoom (drag, scroll, pinch, Ctrl/⌘ + scroll, buttons, keys), zoom to fit.
- R3.11 "Arrange" lays out everything automatically (generalizations and whole–part relations put the parent or whole above). It is undoable.
- R3.12 New classes get a free spot next to something they connect to; existing positions never move by themselves. A class renamed in the text keeps its position.

### R4. Undo and persistence

- R4.1 Undo/redo covers text edits, canvas edits and moves together. Bursts of typing form one undo step.
- R4.2 Diagrams (text and positions), zoom/pan and split size are saved in the browser (localStorage) automatically and restored on the next visit. Nothing leaves the device.
- R4.3 "New" starts a class, sequence or state diagram or a Gantt chart (a menu): an empty class diagram, or one of the others from a short example that shows the main syntax (`src/common/samples.ts`); "Open" loads a `.mmd`, `.mermaid`, `.md` or `.txt` file. Both create a new saved diagram and open it; the previous diagram stays in the list (R4.5).
- R4.5 Several diagrams are saved side by side. The "Diagrams" menu lists them, newest change first, with name, type and age, and switches between them; the open one is saved first. A diagram is named after its content (a sequence diagram's title or first participants, the first class, the state a state diagram starts in, a Gantt chart's title or first task) until the user renames it; an opened file is named after the file, and a chosen name is the download's file name. Deleting asks first and cannot be undone; deleting the last diagram leaves an empty class diagram. Undo history is per diagram and kept while the page is open; switching itself is not an undo step. The next visit opens the diagram that was open last.
- R4.6 The single saved diagram of earlier versions becomes the first diagram of the list; a diagram is never lost to a failed write (the old key is removed only after the new ones are written). If the browser cannot save (storage full or turned off), a message says so once and the app keeps working in memory. Diagrams created, renamed or deleted in another tab show up in the list.
- R4.4 The first visit shows an example diagram that demonstrates the main notation.

### R5. Download

- R5.1 The rendered diagram downloads as **SVG**: standalone, light colors, the diagram font embedded, no editor UI (selection, handles) in it, cropped to the diagram with a margin.
- R5.2 The diagram downloads as **PNG** at 2× resolution on a white background.
- R5.3 The text downloads as a `.mmd` file.
- R5.4 Downloads work offline.

### R6. Installable, offline PWA on GitHub Pages

- R6.1 Hosted as static files on GitHub Pages under a sub-path (`https://martinthoma.github.io/uml-editor-app/`), deployed by GitHub Actions on every push to `main`.
- R6.2 Installable as an app (web app manifest, icons, service worker). Where the browser supports it, an "Install" button appears.
- R6.3 After the first visit the app works completely offline, including fonts and downloads.

### R7. Version and automatic updates

- R7.1 The app shows its version (a build id with the build time) in the help dialog.
- R7.2 The app checks for a newer version on start, when it regains focus or comes back online, and every 15 minutes; the help dialog has "Check for updates".
- R7.3 A newer version downloads in the background. When it is ready, an "Update and reload" button appears; nothing reloads without the user's click. The diagram is saved before reloading and is unchanged afterwards.
- R7.4 Updates work behind Cloudflare (or any CDN) that caches aggressively: a stale cached copy of the page, the worker or the version file must never mix files from different versions, never downgrade, and never leave the user stuck on an old version once the CDN serves the new one.

### R8. Help ("?")

- R8.1 A "?" button (and the `?` key) opens a help dialog with: all keyboard shortcuts, mouse and touch gestures and a short syntax reference (both for the current diagram type), the version and build date, a link to the repository and to open an issue (inviting contributions), and "Check for updates".
- R8.2 The shortcut list in the dialog is generated from the same table that handles the keys, so it is always accurate.

### R9. Accessibility

- R9.1 Every action is reachable by keyboard: shapes, relations, messages, transitions and notes are focusable; the inspector edits everything the canvas can; shortcuts for frequent actions.
- R9.2 Text contrast of at least 4.5:1 in light and dark themes; visible focus.
- R9.3 The theme follows the operating system (light or dark); downloads are always light.

### R10. Sequence diagrams

- R10.1 Supported Mermaid `sequenceDiagram` syntax: `participant` and `actor` declarations with `as` aliases and the `@{ "type": … }` form (the type is shown as «type»); participants in order of declaration or first mention; all message arrows (`->>`, `-->>`, `->`, `-->`, `-x`, `--x`, `-)`, `--)`, `<<->>`, `<<-->>`) with text, `+`/`-` activation shorthand, `activate`/`deactivate`; `Note left of|right of|over A[,B]`; `loop`, `opt`, `break`, `alt`/`else`, `par`/`and`, `critical`/`option`, `rect` blocks, nested; `autonumber` (with start and step); `title`; `<br>` line breaks; `%%` comments.
- R10.2 Valid Mermaid that is not drawn gives a warning and stays in the text: `box`, `create`/`destroy` (the participant is drawn like any other), `link`/`links`/`properties`, half-arrows and central connections. Unknown lines and unclosed blocks are errors.
- R10.3 The layout follows from the text and stores no positions: lifelines left to right, one row per message, note or block line from top to bottom.
- R10.4 Canvas edits, each one undo step written into the text: add a participant or actor (toolbar, `N`, double-click empty space at that horizontal place); rename it (an id-like name renames every mention, other text becomes the display name); drag a participant sideways to reorder the declarations; drag the connect handle below a participant to a lifeline to insert a message at that height (inside the block there), to its own lifeline for a self message, or to empty space for a new participant with a message to it; edit message, note and block texts in place; change arrow type and activation, reverse, move a message or note up and down within its block (inspector or ↑/↓), put a message into a new frame, change a frame's kind and condition, remove a frame (keeping its content); add, place and delete notes; toggle numbering; delete anything (deleting a participant deletes every statement that mentions it).

### R11. State diagrams

- R11.1 Supported Mermaid `stateDiagram-v2` (and `stateDiagram`) syntax: states by id, `state "Label" as Id`, `Id : description` (a lone description is the title, as in Mermaid; several are lines below the id), transitions `A --> B : label`, `[*]` start and end points (separate ones per composite state), `<<choice>>`, `<<fork>>`, `<<join>>`, composite states `state X { … }` nested to any depth, `note left of|right of X : text` and the multi-line `note … end note` form, `direction`, `%%` comments.
- R11.2 Kept in the text but not drawn, with a warning: concurrent regions (`--`, drawn in one frame), `classDef`, `class`, `style` and `:::` styling.
- R11.3 States, pseudo-states, empty composite states and notes have positions like classes (R3.9–R3.12, "Arrange" included). A composite state with states inside is a frame around them; dragging the frame moves its contents.
- R11.4 Canvas edits, each one undo step written into the text: add a state (toolbar, `N`, double-click; inside the composite state under the pointer); rename it or set its display name; change its kind (state, choice, fork, join); add, edit and delete descriptions; make it initial or final (adds `[*] --> X` or `X --> [*]` in its scope); add a transition by dragging the connect handle to another state or to empty space (a new state); edit, reverse and delete transitions; add, edit and delete notes; delete a state with everything inside it and its transitions. New statements go into the scope they belong to (the top level or the body of the right composite state).

### R12. Gantt charts

- R12.1 Supported Mermaid `gantt` syntax: `title`, `dateFormat` (Day.js tokens `YYYY YY MMMM MMM MM M Do DD D HH H hh h mm m ss s SSS SS S A a X x` and `[literal]` text; default `YYYY-MM-DD`), `axisFormat` (d3 `%` codes; default `%Y-%m-%d`), `tickInterval`, `weekday`, `excludes` (`weekends`, weekday names, dates), `includes`, `weekend friday|saturday`, `inclusiveEndDates`, `topAxis`, `section`, and tasks `Name :tags, id, start, end` with the tags `done`, `active`, `crit`, `milestone` and `vert` (a vertical marker line, no row), a start date or `after id …` (the latest end; nothing written means where the task above ends), an end date, a duration (`ms s m h d w M y`, decimals allowed) or `until id …`; `%%` comments.
- R12.2 Dates are worked out as Mermaid does: excluded days push the end of a task with a duration one day later each, and its bar stops before excluded days at its end; end dates are exclusive unless `inclusiveEndDates`; a milestone sits at its start plus half its duration. Unknown ids, unreadable dates, a first task without a start and tasks that depend on themselves are errors on their line; tasks that depend on such a task are drawn without dates. `click` and `displayMode` are kept with a warning; `todayMarker` is accepted, but no today line is drawn, so a download does not depend on the day it is made.
- R12.3 The layout follows from the text and stores no positions: one row per task in text order, sections as bands, a time scale that fits the chart into about 1000px, excluded days shaded.
- R12.4 Canvas edits, each one undo step written into the text: add a task (toolbar, `N`: after the selected task, else at the end of the last section, following the task above; double-click: in the row's section, starting on the date under the pointer) and a section; rename tasks and sections in place; drag a bar sideways to change its start (snapped to the finest unit of `dateFormat`; an end date moves along; a task that started `after` another gets a written date, and a message says so); drag a bar's right end to change its end (an end date stays a date, anything else becomes a duration that counts only included days); drag the connect handle onto another task to let it start `after` this one (this task gets an id; the other keeps its length) or onto empty space for a new task after it; ←/→ move a task by one step of `dateFormat` (Shift: seven days, or six steps for formats with times), ↑/↓ move it past the neighboring task or section line; the inspector sets status (to do, active, done), critical, milestone, start, end or duration, id (renaming it renames every `after` and `until`) and section; toggle `excludes weekends`; delete tasks and sections (with their tasks). Tasks that referred to a deleted task keep their dates.

## Out of scope (for now)

- Other UML diagram types (activity, component, use case, …) and other Mermaid charts.
- Writing positions or styling back into the text.
- Folders, search or tags for saved diagrams; syncing them between devices; collaboration, sharing links.
- Drawing namespace frames, `classDef` styles and click links; sequence `box` groups and participant creation/destruction; concurrent regions of state diagrams as separate areas; Gantt `displayMode: compact`, the today line and arrows between dependent tasks.
