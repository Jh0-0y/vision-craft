/** Name chip sizes in screen px (D4-3): height 18, padding 4 / 6, dot 8, gap 4, label text 12. */
const H = 18;
const PAD_L = 4;
const PAD_R = 6;
const DOT = 8;
const GAP = 4;
const TEXT = 12;

let ctx: CanvasRenderingContext2D | null = null;

/** Width of `label` at 12px in the app font; the canvas and font are set up once (video draws
 * every frame). */
function textWidth(label: string) {
  if (!ctx) {
    ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) return label.length * TEXT * 0.6;
    const font = getComputedStyle(document.documentElement)
      .getPropertyValue("--font-sans")
      .trim();
    ctx.font = `500 ${TEXT}px ${font || "sans-serif"}`;
  }
  return ctx.measureText(label).width;
}

/**
 * The chip over a box's top-left corner in image px (`unit` = image px per screen px):
 * outside above the box, inside when there is no room above (P15b F12).
 */
export function tagShape(x1: number, y1: number, label: string, unit: number) {
  const h = H * unit;
  const w = (PAD_L + DOT + GAP + textWidth(label) + PAD_R) * unit;
  const y = y1 - h >= 0 ? y1 - h : y1;
  return {
    rect: { x: x1, y, width: w, height: h, rx: 4 * unit },
    dot: {
      cx: x1 + (PAD_L + DOT / 2) * unit,
      cy: y + h / 2,
      r: (DOT / 2) * unit,
    },
    text: {
      x: x1 + (PAD_L + DOT + GAP) * unit,
      y: y + h / 2,
      fontSize: TEXT * unit,
    },
  };
}
