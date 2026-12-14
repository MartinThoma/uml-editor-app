# UML Editor: product requirements

This file holds **what** the app must do and for whom. How it looks and feels is in [DESIGN.md](DESIGN.md); how it is built is in [TECH.md](TECH.md). Keep all three up to date when behavior changes.

## Users and purpose

Software developers, students and architects who need a UML class diagram: for a design discussion, documentation, a README, a slide or an exam. They want to write the model quickly as text (and keep that text in version control), but also want to point, drag and click when that is faster, and finally download a good-looking picture.

Success: a class diagram someone is happy to show to others, made in minutes, without an account, a server or an install step, and readable by other tools because the text is standard Mermaid.

## Principles

1. **The text is the source of truth for content.** Classes, members, relations and notes live in the text. The visual editor changes the text surgically; it keeps comments, blank lines and formatting of everything it does not touch.
2. **Layout is the user's, not the text's.** Positions are never written into the text. What the user placed stays where it is until they ask for an automatic arrangement.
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

- R2.1 The language is the class-diagram subset of **Mermaid** (`classDiagram`), so text written here renders on GitHub, GitLab and in other Mermaid tools, and Mermaid text from elsewhere opens here.
- R2.2 Supported: classes (with optional body, label `["…"]`, generics `~T~`, backtick names), stereotypes (`<<interface>>`, `<<abstract>>`, `<<enumeration>>`, any other), attributes and methods with visibility (`+ - # ~`), static (`$`) and abstract (`*`) classifiers, members written as `Class : member`, all relation operators (`<|--`, `*--`, `o--`, `-->`, `..>`, `..|>`, `--`, `..`, reversed and two-way forms, lollipop `()`), multiplicities (`"1"`, `"*"`), relation labels, `note` and `note for Class`, `direction TB|BT|LR|RL`, `namespace` blocks (classes are drawn, the namespace frame is not), `%%` comments, Markdown ```` ```mermaid ```` fences.
- R2.3 Styling statements (`style`, `classDef`, `cssClass`, `click`, `link`, `callback`) are kept in the text but not drawn; the editor shows a warning on them.
- R2.4 A missing `classDiagram` header is a warning, not an error.

### R3. Visual editing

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
- R4.2 The diagram text, positions, zoom/pan and split size are saved in the browser (localStorage) automatically and restored on the next visit.
- R4.3 "New" starts an empty diagram (after confirmation); "Open" loads a `.mmd`, `.mermaid`, `.md` or `.txt` file. Both are undoable within the session.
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

- R8.1 A "?" button (and the `?` key) opens a help dialog with: all keyboard shortcuts, mouse and touch gestures, a short syntax reference, the version and build date, a link to the repository and to open an issue (inviting contributions), and "Check for updates".
- R8.2 The shortcut list in the dialog is generated from the same table that handles the keys, so it is always accurate.

### R9. Accessibility

- R9.1 Every action is reachable by keyboard: classes and notes are focusable; the inspector edits everything the canvas can; shortcuts for frequent actions.
- R9.2 Text contrast of at least 4.5:1 in light and dark themes; visible focus.
- R9.3 The theme follows the operating system (light or dark); downloads are always light.

## Out of scope (for now)

- Other UML diagram types (sequence, state, …).
- Writing positions or styling back into the text.
- Multiple documents in the app (use files), collaboration, sharing links.
- Drawing namespace frames, `classDef` styles and click links.
