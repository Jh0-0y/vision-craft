import { useLayoutEffect, useRef, useState } from "react";

import type { Shape } from "@/domain/labeling/apis/labeling.dto";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  type Corner,
  type Point,
  type Rect,
  moveRect,
  rectFrom,
  resizeRect,
} from "@/utils/labelEdit";

export type Tool = "select" | "box";

type Drag =
  | { kind: "draw"; start: Point; cur: Point }
  | { kind: "move"; i: number; start: Point; cur: Point }
  | { kind: "resize"; i: number; corner: Corner; cur: Point };

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
/** Handle and label sizes in screen pixels. */
const HANDLE_PX = 8;
const LABEL_PX = 12;

/** The image with its boxes drawn over it, in image pixel coordinates. Edits are reported
 * only when a drag ends, so one drag is one undo step. */
export default function LabelCanvas({
  src,
  alt,
  width,
  height,
  shapes,
  names,
  selected,
  tool,
  onSelect,
  onAdd,
  onChange,
  onImageError,
}: Readonly<{
  src: string;
  alt: string;
  width: number;
  height: number;
  shapes: Shape[];
  names: Map<string, string>;
  selected: number | null;
  tool: Tool;
  onSelect: (i: number | null) => void;
  onAdd: (r: Rect) => void;
  onChange: (i: number, r: Rect) => void;
  onImageError: () => void;
}>) {
  // hooks
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const unit = useImagePixelsPerScreenPixel(svgRef, width, height);

  const toImage = (e: React.PointerEvent): Point => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) {
      return { x: 0, y: 0 };
    }
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());

    return { x: p.x, y: p.y };
  };

  const begin = (e: React.PointerEvent, d: Drag) => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture(e.pointerId);
    setDrag(d);
  };

  /** Where shape `i` is while it is being dragged. */
  const shown = (i: number): Rect => {
    const s = shapes[i];
    if (drag?.kind === "move" && drag.i === i) {
      return moveRect(
        s,
        drag.cur.x - drag.start.x,
        drag.cur.y - drag.start.y,
        width,
        height,
      );
    }
    if (drag?.kind === "resize" && drag.i === i) {
      return resizeRect(s, drag.corner, drag.cur, width, height) ?? s;
    }

    return s;
  };

  const finish = () => {
    if (drag?.kind === "draw") {
      const r = rectFrom(drag.start, drag.cur, width, height);
      if (r) {
        onAdd(r);
      }
    } else if (drag) {
      const before = shapes[drag.i];
      const r = shown(drag.i);
      if (
        r.x !== before.x ||
        r.y !== before.y ||
        r.w !== before.w ||
        r.h !== before.h
      ) {
        onChange(drag.i, r);
      }
    }
    setDrag(null);
  };

  const draft =
    drag?.kind === "draw"
      ? rectFrom(drag.start, drag.cur, width, height)
      : null;

  return (
    <div className={styles.stage}>
      <img src={src} alt={alt} draggable={false} onError={onImageError} />
      <svg
        ref={svgRef}
        viewBox={`0 0 ${width} ${height}`}
        className={tool === "box" ? styles.drawing : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) {
            return;
          }
          if (tool === "box") {
            const p = toImage(e);
            begin(e, { kind: "draw", start: p, cur: p });
          } else {
            onSelect(null);
          }
        }}
        onPointerMove={(e) => {
          if (drag) {
            setDrag({ ...drag, cur: toImage(e) });
          }
        }}
        onPointerUp={finish}
        onPointerCancel={() => setDrag(null)}
      >
        {shapes.map((s, i) => {
          const r = shown(i);

          return (
            // Boxes have no ID; the index is the box.
            <g key={i} className={i === selected ? styles.selectedBox : ""}>
              <rect
                x={r.x}
                y={r.y}
                width={r.w}
                height={r.h}
                className={styles.box}
                onPointerDown={(e) => {
                  if (tool !== "select" || e.button !== 0) {
                    return;
                  }
                  onSelect(i);
                  const p = toImage(e);
                  begin(e, { kind: "move", i, start: p, cur: p });
                }}
              />
              <text
                x={r.x}
                y={r.y}
                dy={-LABEL_PX * unit * 0.3}
                fontSize={LABEL_PX * unit}
              >
                {names.get(s.classId) ?? "?"}
              </text>
              {i === selected &&
                tool === "select" &&
                CORNERS.map((c) => (
                  <rect
                    key={c}
                    className={styles.handle}
                    x={
                      (c.endsWith("w") ? r.x : r.x + r.w) -
                      (HANDLE_PX * unit) / 2
                    }
                    y={
                      (c.startsWith("n") ? r.y : r.y + r.h) -
                      (HANDLE_PX * unit) / 2
                    }
                    width={HANDLE_PX * unit}
                    height={HANDLE_PX * unit}
                    onPointerDown={(e) =>
                      begin(e, {
                        kind: "resize",
                        i,
                        corner: c,
                        cur: toImage(e),
                      })
                    }
                  />
                ))}
            </g>
          );
        })}
        {draft && (
          <rect
            x={draft.x}
            y={draft.y}
            width={draft.w}
            height={draft.h}
            className={styles.box}
          />
        )}
      </svg>
    </div>
  );
}

/** Image pixels per screen pixel, so handles and labels keep their size at any window size.
 * The SVG letterboxes like `object-fit: contain`, so the larger ratio wins. */
function useImagePixelsPerScreenPixel(
  ref: React.RefObject<SVGSVGElement | null>,
  width: number,
  height: number,
) {
  const [unit, setUnit] = useState(1);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setUnit(Math.max(width / r.width, height / r.height));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);

    return () => ro.disconnect();
  }, [ref, width, height]);

  return unit;
}
