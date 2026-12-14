# UML Editor: design

This file holds the UI, UX and visual design choices. Requirements are in [PRODUCT.md](PRODUCT.md), technical choices in [TECH.md](TECH.md).

## Direction

**A drafting table for class diagrams.** Calm paper, crisp ink, one cobalt accent for what is selected or actionable. The diagram is the hero; the chrome stays quiet and small. The diagram itself follows textbook UML notation so it reads correctly in a lecture, a design review or a README.

## Principles

- **Quiet chrome, loud content.** Neutral grays for the frame; color only for the accent (selection, primary action, the connect handle), errors and warnings, and the yellow of notes.
- **Text and picture are peers.** Equal footing side by side; the split is adjustable. Everything that can be done on the canvas can also be typed, and the inspector names the text it changes ("Show in text").
- **Direct manipulation first, panels second.** Double-click to add or edit in place; drag to connect. The inspector exists for keyboard users, for discoverability and for fields that are awkward to edit in place (type, multiplicities).
- **Say what happens.** Relation types are shown with their reading ("Inheritance (extends)", "Aggregation (is part of (shared))"), the relation inspector reads as a sentence ("Shape is part of (shared) Canvas"). Confirmation texts say that Undo brings things back.
- **No motion.** Nothing animates; state changes are instant. Suits a precision tool and honours reduced-motion preferences by default.

## Layout

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ▣ UML Editor  New  Open  Download ▾ │ ↶ ↷           [Update] [Install] (?)│  48px top bar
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
- Canvas tools (add class, add note, arrange) float top-left; zoom controls bottom-left; the inspector floats top-right (300px), so the three never collide.
- The status bar under the text shows "N classes · M relations", or the first problem ("1 error · line 6: …") as a button that jumps to it.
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

- In-place editors are real text inputs placed exactly over the edited text and scaled with the zoom. Enter (Ctrl/⌘+Enter for notes) or clicking elsewhere commits; Escape cancels. A class name that is empty, invalid or taken is refused with a toast, and the field resets.
- Inspector fields commit on Enter or blur; Escape resets the field. Each commit is one undo step.
- Keyboard focus on a class selects it; Tab walks through classes and notes.
- Keyboard shortcuts are listed in the help dialog, generated from the same table that handles the keys. Single-key shortcuts (`N`, `L`, `F`, `+`, `-`, `?`, Delete, arrows) only act when focus is not in a text field, and Enter, arrows and Backspace on a focused button or link keep their usual meaning.
- New and Open ask for confirmation (native `confirm`) and mention that Undo brings the old diagram back.
- Toasts (bottom center, 3.2s, `role=status`) report refusals and completed file opens.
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
- Relations are straight lines between box borders. Several relations between the same two classes fan out 18px apart; a relation from a class to itself is a loop at its top-right corner.
- Selection: a 2px accent outline 3px outside the box; a selected relation gets a soft accent underlay.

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

Diagram colors (`--uml-*`) are separate so the canvas can follow the theme while **downloads always use the light palette** (white paper, `#272c35` outlines, `#1b1f27` text, `#f1f3f7` headers, `#fff7d1` notes).

Syntax highlighting: keywords purple, operators and modifiers cobalt (bold), stereotypes and directions orange, strings green, method names teal, comments gray italic.

## Typography

- UI and diagram: **Inter Variable** (bundled, works offline). UI 13px; titles 14–18px.
- Text editor: **JetBrains Mono** 13px / 21px, no ligatures.
- The SVG download embeds the Latin subset of Inter, so the picture looks the same on machines without it.

## App icon

A class box (cobalt header bar, two member lines) above a hollow generalization triangle, ink on paper. Maskable variant has a 70% safe zone.

## Accessibility

- Text contrast ≥ 4.5:1 in both themes; focus ring 2px accent with 2px offset.
- Canvas is an `application` region with instructions in its label; classes and notes are focusable buttons named "Class Shape" / "Note".
- All icon buttons have labels and tooltips that include their shortcut.
- The help dialog is a native modal `<dialog>` (Escape and backdrop click close it).
