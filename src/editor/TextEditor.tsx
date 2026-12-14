import { defaultKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, indentOnInput } from "@codemirror/language";
import { lintGutter, setDiagnostics } from "@codemirror/lint";
import { Annotation, EditorSelection, EditorState } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { Diagnostic } from "../uml/model";
import { mermaidClassLanguage, mermaidHighlightStyle } from "./mermaidLanguage";

/** Marks changes that came from outside (canvas edits, undo), so they are not reported back. */
const External = Annotation.define<boolean>();

export interface TextEditorHandle {
  focus: () => void;
  /** Select a range and scroll it into view. */
  reveal: (from: number, to: number, focus?: boolean) => void;
}

interface TextEditorProps {
  value: string;
  diagnostics: Diagnostic[];
  onChange: (value: string) => void;
}

const editorTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "var(--surface)", color: "var(--ink)" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", fontSize: "13px", lineHeight: "21px", fontVariantLigatures: "none" },
  ".cm-content": { padding: "10px 0 40px", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0 16px 0 6px" },
  ".cm-gutters": { backgroundColor: "var(--surface)", color: "var(--faint)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 6px 0 12px", minWidth: "34px" },
  ".cm-activeLine": { backgroundColor: "var(--active-line)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--active-line)", color: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor": { borderLeftColor: "var(--ink)", borderLeftWidth: "1.5px" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--selection) !important" },
  ".cm-matchingBracket": { backgroundColor: "transparent", outline: "1px solid var(--line-strong)" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy var(--danger)", textUnderlineOffset: "3px" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: "underline wavy var(--warning)", textUnderlineOffset: "3px" },
  ".cm-gutter-lint": { width: "12px" },
  ".cm-tooltip": { border: "1px solid var(--line-strong)", backgroundColor: "var(--surface)", fontFamily: "var(--font-ui)", fontSize: "13px", borderRadius: "6px" },
  ".cm-diagnostic": { padding: "6px 10px" },
  ".cm-diagnostic-error, .cm-diagnostic-warning": { borderLeft: "none" },
  ".cm-diagnostic-error::before": { content: '"Error · "', color: "var(--danger)", fontWeight: "600" },
  ".cm-diagnostic-warning::before": { content: '"Warning · "', color: "var(--warning)", fontWeight: "600" },
});

/**
 * CodeMirror editor for the Mermaid text. It has no undo history of its own:
 * Ctrl+Z reaches the app's history, which covers text and canvas edits alike.
 */
export const TextEditor = forwardRef<TextEditorHandle, TextEditorProps>(function TextEditor({ value, diagnostics, onChange }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          highlightActiveLine(),
          lintGutter(),
          mermaidClassLanguage,
          mermaidHighlightStyle,
          editorTheme,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": "Diagram text (Mermaid class diagram)", spellcheck: "false", autocapitalize: "off", autocorrect: "off" }),
          keymap.of([...defaultKeymap, indentWithTab]),
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            if (update.transactions.some((tr) => tr.annotation(External))) return;
            onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Created once; value changes are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply outside changes as one minimal replacement, so the cursor stays put.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current === value) return;
    let start = 0;
    while (start < current.length && start < value.length && current[start] === value[start]) start++;
    let endCurrent = current.length;
    let endValue = value.length;
    while (endCurrent > start && endValue > start && current[endCurrent - 1] === value[endValue - 1]) {
      endCurrent--;
      endValue--;
    }
    view.dispatch({ changes: { from: start, to: endCurrent, insert: value.slice(start, endValue) }, annotations: External.of(true) });
  }, [value]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const length = view.state.doc.length;
    const clamped = diagnostics.map((d) => ({
      from: Math.min(d.from, length),
      to: Math.min(Math.max(d.to, d.from + 1), length),
      severity: d.severity,
      message: d.message,
    }));
    view.dispatch(setDiagnostics(view.state, clamped));
  }, [diagnostics, value]);

  useImperativeHandle(ref, () => ({
    focus() {
      viewRef.current?.focus();
    },
    reveal(from: number, to: number, focus = false) {
      const view = viewRef.current;
      if (!view) return;
      const length = view.state.doc.length;
      view.dispatch({
        selection: EditorSelection.range(Math.min(from, length), Math.min(to, length)),
        effects: EditorView.scrollIntoView(Math.min(from, length), { y: "center" }),
      });
      if (focus) view.focus();
    },
  }));

  return <div className="text-editor" ref={hostRef} />;
});
