/**
 * Downloads: SVG (standalone, light palette, font embedded), PNG (rendered
 * from that SVG at 2×) and the Mermaid text.
 */
import interFontUrl from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";

/** Light palette for exports, matching the light theme's `--uml-*` variables in styles.css. */
export const EXPORT_PALETTE: Record<string, string> = {
  "--uml-paper": "#ffffff",
  "--uml-box": "#ffffff",
  "--uml-header": "#f1f3f7",
  "--uml-stroke": "#272c35",
  "--uml-edge": "#3a404b",
  "--uml-text": "#1b1f27",
  "--uml-muted": "#5a6271",
  "--uml-note": "#fff7d1",
  "--uml-note-stroke": "#b09a3e",
  "--uml-highlight-opacity": "0.55",
  "--uml-task": "#dbe4f8",
  "--uml-task-stroke": "#3f63b8",
  "--uml-task-active": "#b3c7f1",
  "--uml-task-done": "#e4e6ea",
  "--uml-crit": "#f8d7d3",
  "--uml-crit-stroke": "#b3261e",
  "--uml-band": "#f3f5f9",
  "--uml-grid": "#e3e6eb",
  "--uml-excluded": "#eceef2",
};

const MARGIN = 20;
const SVG_NS = "http://www.w3.org/2000/svg";

/** Replace `var(--uml-…)` references with concrete colors. */
export function resolvePaletteVariables(markup: string, palette: Record<string, string> = EXPORT_PALETTE): string {
  return markup.replace(/var\((--[a-z0-9-]+)\)/gi, (whole, name: string) => palette[name] ?? whole);
}

/** Remove interaction-only elements and attributes from a cloned diagram. */
export function stripInteractiveParts(root: Element): void {
  for (const el of [...root.querySelectorAll("[data-ui]")]) el.remove();
  for (const el of [root, ...root.querySelectorAll("*")]) {
    for (const attr of [...el.attributes]) {
      if (attr.name === "class" || attr.name === "tabindex" || attr.name === "role" || attr.name.startsWith("aria-") || attr.name.startsWith("data-")) {
        el.removeAttribute(attr.name);
      }
    }
  }
}

let fontCss: Promise<string> | null = null;

/** `@font-face` rule with the diagram font as a data URI (loaded once; works offline from the cache). */
function loadEmbeddedFontCss(): Promise<string> {
  fontCss ??= (async () => {
    try {
      const response = await fetch(interFontUrl);
      if (!response.ok) return "";
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return `@font-face{font-family:"Inter Variable";font-style:normal;font-weight:100 900;src:url(data:font/woff2;base64,${btoa(binary)}) format("woff2");}`;
    } catch {
      return "";
    }
  })();
  return fontCss;
}

export interface SvgExport {
  markup: string;
  width: number;
  height: number;
}

/** Build a standalone SVG document from the canvas's `[data-diagram]` group. */
export async function createSvgExport(diagramGroup: SVGGElement, title = "UML class diagram"): Promise<SvgExport> {
  const clone = diagramGroup.cloneNode(true) as SVGGElement;
  // Measure after removing hit areas, so invisible wide strokes don't add margins.
  const probe = document.createElementNS(SVG_NS, "svg");
  probe.setAttribute("style", "position:absolute;left:-10000px;top:0;visibility:hidden");
  stripInteractiveParts(clone);
  probe.appendChild(clone);
  document.body.appendChild(probe);
  let box: DOMRect;
  try {
    box = clone.getBBox();
  } finally {
    probe.remove();
  }
  const x = Math.floor(box.x - MARGIN);
  const y = Math.floor(box.y - MARGIN);
  const width = Math.ceil(box.width + MARGIN * 2);
  const height = Math.ceil(box.height + MARGIN * 2);
  const body = resolvePaletteVariables(new XMLSerializer().serializeToString(clone));
  const font = await loadEmbeddedFontCss();
  const markup =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="${SVG_NS}" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">` +
    `<title>${escapeXml(title)}</title>` +
    (font ? `<style>${font}</style>` : "") +
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${EXPORT_PALETTE["--uml-paper"]}"/>` +
    body +
    `</svg>\n`;
  return { markup, width, height };
}

/** Render an SVG export to a PNG blob at `scale`× resolution. */
export async function createPngBlob(svg: SvgExport, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg.markup], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(svg.width * scale);
    canvas.height = Math.round(svg.height * scale);
    const context = canvas.getContext("2d")!;
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, svg.width, svg.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Offer a blob as a file download. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function escapeXml(text: string): string {
  return text.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
}

/** A file name stem from the diagram: its first name (class, title, state) plus `-diagram`, or `fallback`. */
export function createFileStem(firstName: string | undefined, fallback = "class-diagram"): string {
  const stem = (firstName ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return stem ? `${stem}-diagram` : fallback;
}
