import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import type { Shape } from "@/domain/labeling/apis/labeling.dto";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  type Corner,
  MAX_ZOOM,
  MIN_ZOOM,
  type Point,
  clampPan,
  type Rect,
  moveRect,
  rectFrom,
  resizeRect,
} from "@/utils/labelEdit";

export type Tool = "select" | "box" | "hand";

/** `scale` is screen pixels per image pixel; `null` fits the image in the stage. `pan` moves the
 * image center away from the stage center, in screen pixels. */
export interface View {
  scale: number | null;
  pan: Point;
}

export const FIT_VIEW: View = { scale: null, pan: { x: 0, y: 0 } };

type Drag =
  | { kind: "draw"; start: Point; cur: Point }
  | { kind: "move"; i: number; start: Point; cur: Point }
  | { kind: "resize"; i: number; corner: Corner; cur: Point }
  | { kind: "pan"; from: Point; pan: Point };

const CORNERS: Corner[] = ["nw", "ne", "sw", "se"];
/** Handle and label sizes in screen pixels. */
const HANDLE_PX = 8;
/** Height of a box's name chip, screen px (publish/app.css .bx .tg). */
const TAG_PX = 18;
/** Room kept around the fitted image. */
const FIT_MARGIN = 24;

/** The image with its boxes drawn over it, in image pixel coordinates. Edits are reported
 * only when a drag ends, so one drag is one undo step. */
export default function LabelCanvas({
  src,
  alt,
  width,
  height,
  shapes,
  names,
  colors,
  selected,
  tool,
  view,
  onView,
  onFit,
  onSelect,
  onAdd,
  onChange,
  onImageError,
  dashed,
}: Readonly<{
  src: string;
  alt: string;
  width: number;
  height: number;
  shapes: Shape[];
  names: Map<string, string>;
  /** Class ID → palette slot (1–8). */
  colors: Map<string, number>;
  selected: number | null;
  tool: Tool;
  view: View;
  onView: (v: View) => void;
  /** The fitted scale, so the zoom steps and the percentage start from it. */
  onFit: (scale: number) => void;
  onSelect: (i: number | null) => void;
  onAdd: (r: Rect) => void;
  onChange: (i: number, r: Rect) => void;
  onImageError: () => void;
  /** Boxes not checked yet on a Not Reviewed image: dashed (UI-21). */
  dashed?: ReadonlySet<number>;
}>) {
  // hooks
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { fit, stage } = useFitScale(stageRef, width, height, onFit);

  // Esc drops a box being drawn (native.md Esc order).
  const drawing = drag?.kind === "draw";
  useEffect(() => {
    if (!drawing) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrag(null);
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [drawing]);

  const scale = view.scale ?? fit;
  const unit = 1 / scale;
  const limit = (p: Point, s = scale) =>
    clampPan(p, { w: width * s, h: height * s }, stage);
  // Every pan shown is kept in bounds, and a zoom from the toolbar or keys is saved back clamped.
  const pan = limit(view.pan);
  useEffect(() => {
    if (pan.x !== view.pan.x || pan.y !== view.pan.y) {
      onView({ ...view, pan });
    }
  });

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
    } else if (drag && drag.kind !== "pan") {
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

  const box: CSSProperties = {
    width: width * scale,
    height: height * scale,
    transform: `translate(-50%, -50%) translate(${pan.x}px, ${pan.y}px)`,
  };

  return (
    <div
      ref={stageRef}
      className={`${styles.stage} ${styles[`${tool}Tool`] ?? ""} ${drag?.kind === "pan" ? styles.panning : ""}`}
      onWheel={(e) => {
        // Pinch (and ⌘/Ctrl + wheel) zooms; two-finger scroll pans.
        if (e.ctrlKey || e.metaKey) {
          const next = Math.min(
            MAX_ZOOM,
            Math.max(MIN_ZOOM, scale * Math.exp(-e.deltaY / 100)),
          );
          const k = next / scale;
          onView({
            scale: next,
            pan: limit({ x: pan.x * k, y: pan.y * k }, next),
          });
        } else {
          onView({
            ...view,
            pan: limit({ x: pan.x - e.deltaX, y: pan.y - e.deltaY }),
          });
        }
      }}
    >
      <div className={styles.content} style={box}>
        <img src={src} alt={alt} draggable={false} onError={onImageError} />
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          onPointerDown={(e) => {
            if (e.button !== 0 && e.button !== 1) {
              return;
            }
            if (tool === "hand" || e.button === 1) {
              begin(e, {
                kind: "pan",
                from: { x: e.clientX, y: e.clientY },
                pan,
              });
            } else if (tool === "box") {
              const p = toImage(e);
              begin(e, { kind: "draw", start: p, cur: p });
            } else {
              onSelect(null);
            }
          }}
          onPointerMove={(e) => {
            if (drag?.kind === "pan") {
              onView({
                ...view,
                pan: limit({
                  x: drag.pan.x + e.clientX - drag.from.x,
                  y: drag.pan.y + e.clientY - drag.from.y,
                }),
              });
            } else if (drag) {
              setDrag({ ...drag, cur: toImage(e) });
            }
          }}
          onPointerUp={finish}
          onPointerCancel={() => setDrag(null)}
        >
          {shapes.map((s, i) => {
            const r = shown(i);
            const color = {
              "--c": `var(--category-${colors.get(s.classId) ?? 1})`,
            } as CSSProperties;

            return (
              // Boxes have no ID; the index is the box.
              <g
                key={i}
                style={color}
                className={`${i === selected ? styles.selectedBox : ""} ${dashed?.has(i) ? styles.dashed : ""}`}
              >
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
                {i === selected &&
                  tool === "select" &&
                  CORNERS.map((c) => (
                    <rect
                      key={c}
                      className={`${styles.handle} ${styles[c]}`}
                      x={
                        (c.endsWith("w") ? r.x : r.x + r.w) -
                        (HANDLE_PX * unit) / 2
                      }
                      y={
                        (c.startsWith("n") ? r.y : r.y + r.h) -
                        (HANDLE_PX * unit) / 2
                      }
                      rx={2 * unit}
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
              className={`${styles.box} ${styles.draft}`}
            />
          )}
        </svg>
        {/* Name chips above each box (F12): the same look on any photo. HTML, in screen px. */}
        {shapes.map((s, i) => {
          const r = shown(i);
          // No room above: below the box (.tg.b).
          const below = r.y * scale < TAG_PX + 2;
          return (
            <span
              // Boxes have no ID; the index is the box.
              key={i}
              aria-hidden="true"
              className={`${styles.tag} ${below ? styles.tagBelow : ""} ${dashed?.has(i) ? styles.tagDashed : ""}`}
              style={
                {
                  "--c": `var(--category-${colors.get(s.classId) ?? 1})`,
                  left: r.x * scale,
                  top: (below ? r.y + r.h : r.y) * scale,
                } as CSSProperties
              }
            >
              <i />
              {names.get(s.classId) ?? "?"}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** Screen pixels per image pixel that fit the whole image in the stage, kept up to date. */
function useFitScale(
  ref: React.RefObject<HTMLDivElement | null>,
  width: number,
  height: number,
  onFit: (scale: number) => void,
) {
  const [fit, setFit] = useState(1);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  const report = useRef(onFit);

  useLayoutEffect(() => {
    report.current = onFit;
  });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    const measure = () => {
      const r = el.getBoundingClientRect();
      setStage({ w: r.width, h: r.height });
      const s = Math.min(
        (r.width - FIT_MARGIN * 2) / width,
        (r.height - FIT_MARGIN * 2) / height,
      );
      if (s > 0) {
        setFit(s);
        report.current(s);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);

    return () => ro.disconnect();
  }, [ref, width, height]);

  return { fit, stage };
}
