import { useEffect, useRef, useState } from "react";

import styles from "@/domain/inference/components/Inference.module.css";
import type { Box, ProbeVideo } from "@/domain/inference/apis/inference.dto";
import { tagShape } from "@/domain/inference/components/tag";
import { IconButton } from "@/shared/components/ui/Button";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { mediaUrl } from "@/utils/media";
import { clock, frameAt, timeOf } from "@/utils/video";

const windows = navigator.userAgent.includes("Windows");
const color = (cls: number) => `var(--category-${(cls % 8) + 1})`;
const SVG = "http://www.w3.org/2000/svg";
/** Pause this many frames before the last ready one: the frame callback comes a little late. */
const MARGIN = 2;

/** S16: the inference video with the current frame's boxes, played only as far as results are
 * ready (ADR-005 decision 4). The frame number is `round(mediaTime × fps)` from
 * `requestVideoFrameCallback`, never `currentTime` (X6). */
export default function VideoStage({
  session,
  video,
  ready,
  running,
  fps,
  slice,
  frame,
  boxesAt,
  name,
  onFrame,
}: Readonly<{
  session: string;
  video: ProbeVideo;
  /** Frames with results, from 0. */
  ready: number;
  /** The job still runs: more frames will come. */
  running: boolean;
  /** Real inference fps, null before the first report. */
  fps: number | null;
  slice: boolean;
  frame: number;
  /** Frame k's boxes, already filtered; read when that frame is drawn. */
  boxesAt: (k: number) => Box[];
  name: (cls: number) => string;
  onFrame: (k: number) => void;
}>) {
  const { t } = useI18n();
  const ti = t.inference;
  const ref = useRef<HTMLVideoElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const boxesRef = useRef<SVGGElement>(null);
  const [playing, setPlaying] = useState(false);
  // Paused at the ready edge; plays on by itself when more frames are ready.
  const [waiting, setWaiting] = useState(false);
  const [unit, setUnit] = useState(1);
  // Boxes go straight into the SVG, not through React state: in the frame callback they show with
  // the frame itself; a re-render would show them a rendering step late (PM P6 J-1).
  const draw = (k: number) => {
    const g = boxesRef.current;
    if (!g) return;
    g.replaceChildren(
      ...boxesAt(k).map((b) => {
        const [x1, y1, x2, y2] = b.xyxy;
        const one = document.createElementNS(SVG, "g");
        one.style.color = color(b.cls);
        const rect = document.createElementNS(SVG, "rect");
        for (const [a, v] of [
          ["x", x1],
          ["y", y1],
          ["width", x2 - x1],
          ["height", y2 - y1],
        ] as const)
          rect.setAttribute(a, String(v));
        rect.setAttribute("class", styles.box);
        const label = name(b.cls);
        const shape = tagShape(x1, y1, label, unit);
        const tag = document.createElementNS(SVG, "g");
        tag.setAttribute("class", styles.tag);
        for (const [el, attrs] of [
          ["rect", shape.rect],
          ["circle", shape.dot],
          ["text", shape.text],
        ] as const) {
          const n = document.createElementNS(SVG, el);
          for (const [a, v] of Object.entries(attrs))
            n.setAttribute(a === "fontSize" ? "font-size" : a, String(v));
          if (el === "text") n.textContent = label;
          tag.append(n);
        }
        one.append(rect, tag);
        return one;
      }),
    );
  };
  const live = useRef({ ready, running, onFrame, draw });
  useEffect(() => {
    live.current = { ready, running, onFrame, draw };
  });
  // Paused, sought, new results, filters or size changed: the current frame again.
  useEffect(() => draw(frame));

  const total = video.frames;
  const last = Math.max(0, ready - 1);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    let id = 0;
    const cb: VideoFrameRequestCallback = (_now, meta) => {
      const k = frameAt(meta.mediaTime, video.fps);
      const l = live.current;
      l.draw(k);
      l.onFrame(k);
      // A run stopped early holds at its last ready frame too; a full run plays to the end.
      const edge = l.running ? l.ready - 1 - MARGIN : l.ready - 1;
      if (!v.paused && l.ready < total && k >= edge) {
        v.pause();
        if (l.running) setWaiting(true);
        else v.currentTime = timeOf(Math.max(0, l.ready - 1), video.fps);
      }
      id = v.requestVideoFrameCallback(cb);
    };
    id = v.requestVideoFrameCallback(cb);
    return () => v.cancelVideoFrameCallback(id);
  }, [video.id, video.fps, total]);

  // `waiting` clears when the video plays (onPlay) or the job ends (`holding`).
  const holding = waiting && running;
  useEffect(() => {
    if (holding && ready - 1 - MARGIN > frame) void ref.current?.play();
  }, [holding, ready, frame]);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width && r.height)
        setUnit(Math.max(video.width / r.width, video.height / r.height));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [video]);

  const seek = (k: number) => {
    const v = ref.current;
    if (!v || ready === 0) return;
    const to = Math.min(Math.max(0, k), last);
    setWaiting(false);
    v.currentTime = timeOf(to, video.fps);
    onFrame(to);
  };
  const toggle = () => {
    const v = ref.current;
    if (!v) return;
    if (playing || holding) {
      setWaiting(false);
      v.pause();
    } else if (running && frame >= last - MARGIN) {
      setWaiting(true);
    } else {
      if (frame >= last) v.currentTime = 0;
      void v.play();
    }
  };

  const secs = (k: number) => (k * video.fps[1]) / video.fps[0];
  const pct = (n: number) =>
    `${(Math.min(n, total) / Math.max(1, total)) * 100}%`;
  const fpsText = fps === null ? "—" : fps.toFixed(fps < 10 ? 1 : 0);
  const preparingFirst = running && ready === 0;

  return (
    <>
      <div className={styles.canvas}>
        <div className={styles.player}>
          <video
            ref={ref}
            className={styles.video}
            src={mediaUrl(session, video.id, { windows })}
            preload="auto"
            playsInline
            muted
            onPlay={() => {
              setPlaying(true);
              setWaiting(false);
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            // Back from another tab: show the frame that was on screen.
            onLoadedMetadata={(e) => {
              if (frame > 0)
                e.currentTarget.currentTime = timeOf(frame, video.fps);
            }}
          />
          <svg
            ref={svgRef}
            className={styles.overlay}
            viewBox={`0 0 ${video.width} ${video.height}`}
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label={video.originalName}
          >
            <g ref={boxesRef} />
          </svg>
        </div>
        {preparingFirst && (
          <div className={styles.busy} role="status">
            <Icon name="loader" size="sm" />
            {ti.firstPart}
          </div>
        )}
      </div>
      <div className={styles.timebar}>
        <div className={styles.vtl}>
          <i className={styles.ready} style={{ width: pct(ready) }} />
          <i className={styles.played} style={{ width: pct(frame + 1) }} />
          <input
            type="range"
            className={styles.seek}
            min={0}
            max={Math.max(0, total - 1)}
            value={frame}
            disabled={ready === 0}
            aria-label={ti.position}
            aria-valuetext={`${clock(secs(frame))} · ${ti.frameNo(String(frame))}`}
            onChange={(e) => seek(Number(e.target.value))}
          />
        </div>
        <div className={styles.trow}>
          <IconButton
            icon={playing || holding ? "pause" : "play"}
            label={
              ready === 0 ? ti.waiting : playing || holding ? ti.pause : ti.play
            }
            disabled={ready === 0}
            onClick={toggle}
          />
          <span className={styles.num}>
            <b>{clock(secs(frame))}</b> / {clock(video.duration)} ·{" "}
            {ti.frameNo(frame.toLocaleString())}
          </span>
          <span className={styles.sp} />
          <div className={styles.legend}>
            <span>
              <i className={styles.lPlayed} />
              {ti.played}
            </span>
            <span>
              <i className={styles.lReady} />
              {ti.readyLegend}
            </span>
            <span>
              <i className={styles.lNot} />
              {ti.notYet}
            </span>
          </div>
          <span className={`${styles.chip} ${styles.num}`}>
            {ti.readyUntil(clock(secs(ready)))}
          </span>
          <span className={`${styles.chip} ${styles.info} ${styles.num}`}>
            {ti.realFps(fpsText)}
          </span>
        </div>
        <div className={styles.foot}>
          <Icon name="info" size="sm" />
          <span>
            {ti.videoNote}
            {slice && ` ${ti.sliceSlow}`}
          </span>
        </div>
      </div>
    </>
  );
}
