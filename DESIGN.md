# UML Editor: design

This file holds the UI, UX and visual design choices. Requirements are in [PRODUCT.md](PRODUCT.md), technical choices in [TECH.md](TECH.md).

## Direction

**A drafting table for UML diagrams** (class, sequence, state) and Gantt charts. Calm paper, crisp ink, one cobalt accent for what is selected or actionable. The diagram is the hero; the chrome stays quiet and small. The diagram itself follows textbook UML notation so it reads correctly in a lecture, a design review or a README.

## Principles

- **Quiet chrome, loud content.** Neutral grays for the frame; color only for the accent (selection, primary action, the connect handle), errors and warnings, and the yellow of notes.
- **Text and picture are peers.** Equal footing side by side; the split is adjustable. Everything that can be done on the canvas can also be typed, and the inspector names the text it changes ("Show in text").
- **Direct manipulation first, panels second.** Double-click to add or edit in place; drag to connect. The inspector exists for keyboard users, for discoverability and for fields that are awkward to edit in place (type, multiplicities).
- **Say what happens.** Relation types are shown with their reading ("Inheritance (extends)", "Aggregation (is part of (shared))"), the relation inspector reads as a sentence ("Shape is part of (shared) Canvas"). Confirmation texts say whether Undo brings things back (deleting a saved diagram says it cannot be undone).
- **No motion.** Nothing animates; state changes are instant. Suits a precision tool and honours reduced-motion preferences by default.

## Layout

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ▣ UML Editor  ❐ Shape ▾ New ▾  Open  Download ▾ │ ↶ ↷ [Update] [Install] ?│  48px top bar
├──────────────────────────┬─┬─────────────────────────────────────────────┤
│  1 classDiagram          │ │ [Class] [Note] [Arrange]        ┌──────────┐ │
│  2   class Shape {       │ │                                 │Inspector │ │
│  …   (CodeMirror)        │ │        diagram canvas           │ (when    │ │
│                          │ │        (dot grid)               │ selected)│ │
│                          │ │                                 └──────────┘ │
│ 5 classes · 4 relations  │ │ [− + ⤢]                                     │
└──────────────────────────┴─┴─────────────────────────────────────────────┘
```

- Text pane 38% wide by default, resizable between 18% and 70% with the 6px splitter.
- Canvas tools float top-left and depend on the diagram type: class diagrams [Class] [Note] [Arrange], sequence diagrams [Participant] [Actor] [Note] [Numbers] (a toggle for `autonumber`), state diagrams [State] [Note] [Arrange], Gantt charts [Task] [Section] [Skip weekends] (a toggle for `excludes weekends`). Zoom controls sit bottom-left; the inspector floats top-right (300px), so the three never collide.
- The first top-bar button names the open diagram (stacked-sheets icon, name cut with an ellipsis after 180px) and opens the list of saved diagrams: a popover (360px, scrolls after 420px) with one row per diagram, newest change first. A row shows the name and "Type · age" ("Sequence diagram · 5 min ago"); the open one has a bold name, the hover background and a 3px accent bar on the left. Each row ends with Rename (pencil) and Delete (trash) icon buttons; Rename turns the name into a field (Enter or blur saves, Escape cancels, an empty name goes back to the name from the content). A footnote says the diagrams live in this browser only.
- "New" is a menu: class, sequence or state diagram or Gantt chart, each with its header as the hint. The others start from a short example (an online order; a document review; a website relaunch) whose comments say how to begin. The new diagram opens next to the old ones, and a toast says that the previous diagram is under Diagrams.
- Each diagram keeps its zoom and pan while the page is open; a diagram opened for the first time zooms to fit.
- The status bar under the text shows "N classes · M relations" ("N participants · M messages", "N states · M transitions", "N tasks · M sections"), or the first problem ("1 error · line 6: …") as a button that jumps to it.
- **Narrow screens (≤ 760px):** labels in the top bar and canvas tools collapse to icons, text and diagram become two tabs ("Text" shows an error count badge), zoom controls move top-right, and the inspector becomes a bottom sheet (max 58% height). The hidden tab stays laid out (`visibility: hidden`) so downloads still work from the text tab.

## Interaction

| Gesture | Effect |
|---|---|
| Click class / note / relation | Select it (inspector opens) |
| Click empty space | Clear selection |
| Drag class or note | Move it (4px threshold, one undo step on release) |
| Drag empty space / scroll | Pan |
| Ctrl/⌘ + scroll, pinch | Zoom around the pointer (15%–400%) |
| Double-click empty space | New class there, name field open |
| Double-click class name / member / note | Edit in place |
| Double-click empty part of a compartment | Add attribute or method there |
| Drag the round handle right of the selected class | Connect: drop on a class for an association, on empty space for a new connected class |

Sequence diagrams:

| Gesture | Effect |
|---|---|
| Double-click empty space | New participant at that horizontal place, name field open |
| Double-click a participant, message, note or frame condition | Edit it in place (a name that is not a valid id becomes the display name) |
| Drag a participant sideways | Reorder the lifelines (vertical movement is ignored) |
| Drag the round handle below the selected participant | Send a message: drop on a lifeline at the height where it goes (inside the frame there), on its own lifeline for a self message, on empty space for a new participant |
| ↑ / ↓ on a selected message or note | Move it one step within its frame |
| ← / → on a selected participant | Move it one place |

State diagrams:

| Gesture | Effect |
|---|---|
| Double-click empty space | New state there (inside the composite state whose frame is under the pointer) |
| Double-click a state title, description line, transition label or note | Edit it in place |
| Double-click a composite state's frame below its title | New state inside it |
| Drag a state, pseudo-state or note | Move it; dragging a frame moves everything in it |
| Drag the round handle of the selected state | Add a transition: drop on a state, or on empty space for a new connected state |

Gantt charts:

| Gesture | Effect |
|---|---|
| Double-click empty space | New task in that row's section, starting on the date under the pointer, name field open |
| Double-click a task or section name | Edit it in place |
| Drag a bar sideways | Change its start (snapped to the date format's finest unit, the bar follows the pointer while dragging) |
| Drag the right end of a bar | Change its end or duration (the pointer becomes a resize arrow there) |
| Drag the round handle right of the selected task | Drop on another task's row: that task starts after this one; on empty space: a new task after this one |
| ← / → on a selected task | One step of the date format earlier or later, usually a day (Shift: a week; six steps when the format has times) |
| ↑ / ↓ on a selected task | Move it past the neighboring task, or past a section line into that section |

- In-place editors are real text inputs placed exactly over the edited text and scaled with the zoom. Enter (Ctrl/⌘+Enter for notes) or clicking elsewhere commits; Escape cancels. A class name that is empty, invalid or taken is refused with a toast, and the field resets.
- Inspector fields commit on Enter or blur; Escape resets the field. Each commit is one undo step.
- The inspector floats over the canvas and can cover the shape just selected. For half a second after a press on a shape it lets clicks through, so a double-click on a covered shape still edits it.
- Keyboard focus on a class selects it; Tab walks through classes and notes.
- Keyboard shortcuts are listed in the help dialog, generated from the same table that handles the keys. Single-key shortcuts (`N`, `L`, `F`, `+`, `-`, `?`, Delete, arrows) only act when focus is not in a text field, and Enter, arrows and Backspace on a focused button or link keep their usual meaning.
- New and Open do not ask: they never replace a diagram. Open asks only when the file contains no diagram. Deleting a saved diagram asks (native `confirm`) and says that it cannot be undone.
- Toasts (bottom center, 3.2s, `role=status`) report refusals, completed file opens, new diagrams, and (once) that the browser could not save.
- The "Update and reload" button appears in the top bar only when a new version is fully downloaded; it is the only primary (filled) button in the app.

## UML notation

| Relation | Line | End at the decorated side |
|---|---|---|
| Inheritance | solid | hollow triangle |
| Realization | dashed (6/4) | hollow triangle |
| Composition | solid | filled diamond |
| Aggregation | solid | hollow diamond |
| Association | solid | open arrow |
| Dependency | dashed | open arrow |
| Link / dashed link | solid / dashed | none |
| Lollipop (`()`) | solid | small hollow circle |

- Class boxes: header with optional «stereotype» (12px, muted) above the bold name (14px/600, centered, *italic* for abstract classes); attribute and method compartments separated by 1px lines; 4px corner radius; 1.3px outline; a faint header tint.
- Members are left-aligned at 13px. Methods show as `name(args) : Return`, as Mermaid does. Static members are underlined, abstract members italic. Generics `~T~` show as `<T>`.
- Plain and abstract classes always show both compartments (an empty one is a 10px strip), as in UML; interfaces and enumerations show only non-empty compartments.
- Multiplicities sit 22px from the line end, 12px to the side; labels sit at the line's middle in italics. Both have a halo in the paper color so lines never cut through text.
- Notes: pale yellow with a folded corner, text wrapped at 240px, connected to their class by a dashed line.
- Relations are straight lines between box borders. Several relations between the same two classes fan out 18px apart; a relation from a class (or state) to itself is a loop at a corner: the first at the top right, then bottom right, bottom left and top left, and from the fifth on the corners again with larger loops. Its label sits diagonally outside the loop, its nearest corner 3px from the loop's outermost point, so it touches neither the loop nor the box.
- Selection: a 2px accent outline 3px outside the box; a selected relation gets a soft accent underlay.

### Sequence diagrams

- Participants: a box with a faint header tint and the bold name (a «type» line above it for `@{ "type": … }`), or for actors a stick figure with the name below. The head is repeated at the bottom of the lifeline; all heads have the height of the tallest.
- Lifelines: dashed (5/4) in the muted color. Activation bars: 10px wide, header tint, nested bars offset by half a bar.
- Messages: solid or dashed (6/4) lines with a filled arrowhead (`->>`), an open arrowhead (`-)`), a cross (`-x`) or no head (`->`); two-way arrows have heads at both ends. The text sits above the line, centered; a self message is a loop to the right with the text left-aligned above it. With `autonumber`, a dark circle with the number sits at the start of the line.
- Frames (`loop`, `alt`, …): a thin outline spanning the boxes of the participants involved, the keyword in a pentagon tab at the top-left and the condition as `[condition]` next to it; `else`/`and`/`option` branches are dashed dividers with their `[condition]`. `rect` is a colored background (the color from the text at 55% opacity, 22% in the dark theme) without an outline.
- Notes: the yellow folded-corner note, beside or over the lifelines, text wrapped at 220px.
- A `title` is centered above the participants at 16px/600.

### State diagrams

- States: rounded boxes (10px radius) with the bold title; description lines below a divider, left-aligned. As in Mermaid, a state with a single description shows that description as its title.
- Start: filled 20px circle. End: 24px circle with a filled inner circle. Choice: 32px diamond. Fork/join: a 90×9px filled bar (vertical for LR/RL).
- Composite states: a frame with a 32px header band holding the title, around the states inside; an empty composite is a 160×80 box with the same header.
- Transitions: straight solid lines with an open arrowhead, clipped to circles and diamonds; labels at the middle with a paper halo, drawn above the states so a box next to a line never hides its label; parallel transitions fan out like relations.
- Notes: as in class diagrams, connected to their state with a dashed line.

### Gantt charts

- One 32px row per task, in text order; bars are 20px high with a 3px radius. The task name sits centered in the bar when it fits (with 8px to spare on each side), else 6px right of it.
- Bars by state: a pale cobalt fill with a cobalt outline; `active` a stronger cobalt fill; `done` gray with a muted outline; `crit` a pale red fill with a red outline (`crit` and `done` together: gray with a red outline). Milestones are 20px diamonds filled with the outline color.
- Sections: every other section has a faint band behind its rows; its name sits left of the time area in 13px/600. A section without tasks keeps one empty row so it can be selected and filled.
- Time axis below the rows (above with `topAxis`): a thin line, 5px ticks, labels in 11.5px muted text, and pale grid lines through the rows. Without `tickInterval` the finest interval is chosen whose labels neither overlap nor repeat (an axis that shows only dates never ticks within a day). Excluded days are pale gray columns.
- `vert` markers: dashed vertical lines across the rows, labeled below the axis.
- The selected task gets the accent outline and a short accent line at the bar's right end, where it can be resized; the connect handle sits right of the bar and its label.
- No today line: the picture does not change from one day to the next.

## Color

All colors are CSS custom properties; dark values apply through `prefers-color-scheme: dark`.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#f7f7f4` | `#16191e` | Top bar, page |
| `--surface` | `#ffffff` | `#1c2027` | Text editor, inspector, dialogs, buttons |
| `--canvas` | `#f4f4f0` | `#121519` | Canvas background |
| `--grid` | `#d5d7d2` | `#2b3038` | Canvas dot grid (24px) |
| `--ink` | `#1b1f27` | `#e6e9ef` | Text |
| `--muted` | `#5a6271` | `#a0a8b6` | Secondary text, hints |
| `--line` / `--line-strong` | `#e4e5e1` / `#c8cbd0` | `#2a2f38` / `#3b424d` | Dividers / control borders |
| `--accent` | `#2f5fd0` | `#6d93f2` | Selection, connect handle, links, primary button |
| `--danger` | `#b3261e` | `#f28b82` | Errors, delete |
| `--warning` | `#9a6200` | `#e0b050` | Warnings |

Diagram colors (`--uml-*`, plus `--uml-highlight-opacity` for sequence `rect` backgrounds) are separate so the canvas can follow the theme while **downloads always use the light palette** (white paper, `#272c35` outlines, `#1b1f27` text, `#f1f3f7` headers, `#fff7d1` notes; Gantt bars `#dbe4f8`/`#3f63b8`, active `#b3c7f1`, done `#e4e6ea`, critical `#f8d7d3`/`#b3261e`, section bands `#f3f5f9`, grid `#e3e6eb`, excluded days `#eceef2`).

Syntax highlighting: keywords purple, operators and modifiers cobalt (bold), stereotypes and directions orange, strings green, method names teal, comments gray italic.

## Typography

- UI and diagram: **Inter Variable** (bundled, works offline). UI 13px; titles 14–18px.
- Text editor: **JetBrains Mono** 13px / 21px, no ligatures.
- The SVG download embeds the Latin subset of Inter, so the picture looks the same on machines without it.

## App icon

A class box (cobalt header bar, two member lines) above a hollow generalization triangle, ink on paper. Maskable variant has a 70% safe zone.

## Accessibility

- Text contrast ≥ 4.5:1 in both themes; focus ring 2px accent with 2px offset.
- Canvas is an `application` region with instructions in its label (per diagram type); shapes are focusable buttons with names such as "Class Shape", "Participant Alice", "Message from A to B: Hello", "State Idle", "Transition from Idle to Busy: start", "Task Design", "Milestone Go live", "Section Build" or "Note".
- All icon buttons have labels and tooltips that include their shortcut.
- The help dialog is a native modal `<dialog>` (Escape and backdrop click close it).
