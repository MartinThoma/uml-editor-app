import { describe, expect, it } from "vitest";
import type { Relation } from "../uml/model";
import { computeRelationGeometry } from "./edges";
import type { Point, Rect } from "./layout";
import { EDGE_FONT, measureTextWidth } from "./metrics";

const RECT: Rect = { x: 100, y: 100, width: 120, height: 46 };

function createSelfRelation(label: string | null, index = 0): Relation {
  const span = { from: 0, to: 0 };
  return { id: `S|S|${index}`, from: "S", to: "S", fromEnd: "none", toEnd: "arrow", dashed: false, fromSpan: span, toSpan: span, fromCardinality: null, toCardinality: null, label, span };
}

/** Points along a `M p0 C c1 c2 p3` path. */
function sampleCurve(path: string, steps = 60): Point[] {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = path.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const a = u * u * u;
    const b = 3 * u * u * t;
    const c = 3 * u * t * t;
    const d = t * t * t;
    points.push({ x: a * x0 + b * x1 + c * x2 + d * x3, y: a * y0 + b * y1 + c * y2 + d * y3 });
  }
  return points;
}

/** The label's box as the SVG components draw it: centered text, 15px per line. */
function getLabelBox(label: string, center: Point): Rect {
  const lines = label.split("\n");
  const width = Math.max(...lines.map((line) => measureTextWidth(line, EDGE_FONT)));
  const height = lines.length * 15;
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}

function checkInside(p: Point, r: Rect): boolean {
  return p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height;
}

describe("self-loop labels", () => {
  it.each([
    { id: "one-letter", label: "a" },
    { id: "long-label", label: "new version / notify subscribers" },
    { id: "two-lines", label: "retry\n[attempts < 3]" },
  ])("$id: the label sits next to its loop without touching it or the box", ({ label }) => {
    const [geometry] = computeRelationGeometry([createSelfRelation(label)], new Map([["S", RECT]]));
    const box = getLabelBox(label, geometry.label!);
    const curve = sampleCurve(geometry.path);

    expect(curve.filter((p) => checkInside(p, box))).toEqual([]);
    expect(box.y + box.height).toBeLessThanOrEqual(RECT.y);
    // Close to the loop: the label's lower left corner is a few pixels from the curve.
    const corner = { x: box.x, y: box.y + box.height };
    const distance = Math.min(...curve.map((p) => Math.hypot(p.x - corner.x, p.y - corner.y)));
    expect(distance).toBeLessThan(8);
  });

  it("puts several loops of one box at different corners, each label clear of every loop", () => {
    const labels = ["next", "children of a node", "parent", "sibling"];
    const relations = labels.map((label, i) => createSelfRelation(label, i));
    const geometry = computeRelationGeometry(relations, new Map([["S", RECT]]));
    const curves = geometry.map((g) => sampleCurve(g.path));
    const boxes = geometry.map((g, i) => getLabelBox(labels[i], g.label!));

    for (const box of boxes) {
      expect(curves.flat().filter((p) => checkInside(p, box))).toEqual([]);
      expect(checkInside({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, RECT)).toBe(false);
    }
    // The four loops use the four corners: their outermost points lie in four different quadrants around the box.
    const center = { x: RECT.x + RECT.width / 2, y: RECT.y + RECT.height / 2 };
    const quadrants = geometry.map((g) => `${Math.sign(g.mid.x - center.x)},${Math.sign(g.mid.y - center.y)}`);
    expect(new Set(quadrants).size).toBe(4);
  });

  it("has a label point that lies on the loop's outermost part", () => {
    const [geometry] = computeRelationGeometry([createSelfRelation("a")], new Map([["S", RECT]]));
    const curve = sampleCurve(geometry.path);
    const distance = Math.min(...curve.map((p) => Math.hypot(p.x - geometry.mid.x, p.y - geometry.mid.y)));
    expect(distance).toBeLessThan(1);
  });
});
