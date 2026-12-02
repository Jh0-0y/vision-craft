import { useCallback, useEffect, useRef, useState } from "react";

import type { Dataset, ImageItem } from "@/domain/dataset/apis/dataset.dto";
import ClassPicker from "@/domain/labeling/components/ClassPicker";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import LabelCanvas, {
  FIT_VIEW,
  type Tool,
  type View,
} from "@/domain/labeling/components/LabelCanvas";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  useClasses,
  useImageFilePath,
  useLabels,
  useSaveLabels,
  useSetReviewed,
} from "@/domain/labeling/queries/labeling";
import DeleteImagesDialog from "@/domain/dataset/components/DeleteImagesDialog";
import call from "@/shared/api";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { EmptyState, Note, Skeleton } from "@/shared/components/ui/Feedback";
import { Badge } from "@/shared/components/ui/Chip";
import Icon from "@/shared/components/ui/Icon";
import PageHead, { PageBack } from "@/shared/components/ui/PageHead";
import Tooltip from "@/shared/components/ui/Tooltip";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { originOf } from "@/domain/labeling/store/slice";
import { useStore } from "@/shared/store/rootStore";
import { useFlag } from "@/domain/settings/queries/settings";
import {
  type Rect,
  addShape,
  duplicateShape,
  moveRect,
  sameBox,
  zoomStep,
} from "@/utils/labelEdit";
import { mediaUrl } from "@/utils/media";
import { toolbarStep } from "@/utils/shortcut";

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
const MOD = windows ? "Ctrl+" : "⌘";
/** The shortcut guide's keys as Windows writes them (D10-05). */
const WIN_KEYS: Record<string, string> = {
  "⌫": "Delete",
  "⌘D": "Ctrl+D",
  "⌘Z ⇧⌘Z": "Ctrl+Z Ctrl+Y",
  "⌘0 ⌘+ ⌘−": "Ctrl+0 Ctrl++ Ctrl+−",
};
/** Edits are saved this long after the last change, and when leaving the image. */
const SAVE_DELAY_MS = 1_000;
/** Thumbnails in the bottom strip, from the open one on (a few before it). */
const STRIP = 14;
const STRIP_BEFORE = 3;

/** True when a key press belongs to a text field, not to a shortcut. */
export function typingIn(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [contenteditable]") !== null
  );
}

/** UI-21~23 image detail: label and review one image at a time. `images` is the list it was
 * opened from (fixed while open, so n / N stay put); `filterName` names that list. */
export default function LabelingScreen({
  session,
  dataset,
  images,
  imageId,
  filterName,
  onOpen,
  onClose,
}: Readonly<{
  session: string;
  dataset: Dataset;
  images: ImageItem[];
  imageId: string;
  filterName: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  const [tool, setTool] = useState<Tool>("select");
  const [classId, setClassId] = useState<string>();
  const [broken, setBroken] = useState(false);
  const [view, setView] = useState<View>(FIT_VIEW);
  const [fit, setFit] = useState(1);
  const [spaceHand, setSpaceHand] = useState(false);
  /** Open class popover: on box row `i`, or "new" for the first class. */
  const [picker, setPicker] = useState<number | "new" | null>(null);
  // D3-18: only the person shows or hides the panel, kept across launches. It starts folded below
  // 1280 px wide (native.md) until toggled.
  const panelFlag = useFlag("inspectorLabeling");
  const [narrowFold, setNarrowFold] = useState(() => window.innerWidth < 1280);
  const inspector = panelFlag.on && !narrowFold;
  const toggleInspector = () => {
    setNarrowFold(false);
    panelFlag.set(!inspector);
  };

  // store
  const editor = useStore((s) => s.editor);
  const openLabels = useStore((s) => s.openLabels);
  const closeLabels = useStore((s) => s.closeLabels);
  const editLabels = useStore((s) => s.editLabels);
  const undo = useStore((s) => s.undoLabels);
  const redo = useStore((s) => s.redoLabels);
  const selectShape = useStore((s) => s.selectShape);

  // queries
  const index = images.findIndex((i) => i.id === imageId);
  const image = images[index];
  const { labels, isError, refetch } = useLabels(session, imageId);
  const { classes } = useClasses(session, dataset.id);
  const reviewedNow = useRef(false);
  useEffect(() => {
    reviewedNow.current = image?.reviewed ?? false;
  });
  const { flush, isSaving, error, reset } = useAutosave(session, reviewedNow);
  const { setReviewed } = useSetReviewed(session);
  const [deleting, setDeleting] = useState(false);
  const { path } = useImageFilePath(session, imageId, broken || isError);

  const ready = editor.imageId === imageId;
  const doc = editor.doc;
  const current = classes.find((c) => c.id === classId) ?? classes[0];
  const names = new Map(classes.map((c) => [c.id, c.name]));
  const colors = new Map(
    classes.map((c) => [c.id, (c.color % 8) + 1] as const),
  );
  const scale = view.scale ?? fit;
  const sel =
    editor.selected === null ? undefined : doc.shapes[editor.selected];
  const nr = image ? !image.reviewed : false;
  // On a Not Reviewed image, a box as opened (followed by `originOf`, F14) is "not checked"
  // (dashed); one moved or given another class is "edited"; a drawn one has no mark.
  const untouched = new Set(
    nr
      ? doc.shapes.flatMap((s, i) => {
          const o = originOf(s);
          return o !== undefined && sameBox(s, editor.base[o]) ? [i] : [];
        })
      : [],
  );

  // Leaving without the back button (another section picked): save what is left and close, so
  // the next open reads fresh labels.
  useEffect(
    () => () => {
      void flush().finally(closeLabels);
    },
    [flush, closeLabels],
  );

  useEffect(() => {
    if (labels && editor.imageId !== imageId) {
      openLabels(imageId, labels);
    }
  }, [labels, imageId, editor.imageId, openLabels]);

  /** Reads the saved labels again, dropping edits (after a conflict). */
  const reload = async () => {
    const r = await refetch();
    if (r.data) {
      reset();
      openLabels(imageId, r.data);
    }
  };

  const go = async (id: string | undefined) => {
    if (id && id !== imageId && (await flush())) {
      setBroken(false);
      setView(FIT_VIEW);
      setPicker(null);
      reset();
      onOpen(id);
    }
  };
  const step = (dir: 1 | -1) => void go(images[index + dir]?.id);
  const close = async () => {
    if (await flush()) {
      closeLabels();
      onClose();
    }
  };

  /** ⌘↵: marks this image Reviewed (0 boxes = Empty) and opens the next one in the list; after
   * the last one, back to Images (UI-24). */
  const reviewAndNext = async () => {
    if (!image || !ready) {
      return;
    }
    const dirty = editor.version !== editor.savedVersion;
    if (dirty || (nr && image.labelState === "none")) {
      if (!(await flush(true))) {
        return;
      }
    } else if (nr) {
      setReviewed({
        datasetId: dataset.id,
        imageIds: [image.id],
        reviewed: true,
      });
    }
    const next = images[index + 1];
    if (next) {
      void go(next.id);
    } else {
      void close();
    }
  };
  const markNotReviewed = async () => {
    if (image?.reviewed && (await flush())) {
      setReviewed({
        datasetId: dataset.id,
        imageIds: [image.id],
        reviewed: false,
      });
    }
  };

  const deleteShape = (i: number | null) => {
    if (i !== null) {
      editLabels(
        { ...doc, shapes: doc.shapes.filter((_, j) => j !== i) },
        null,
      );
    }
  };
  /** A class for box `i` (the selected one by default); it is also the class to draw with. */
  const pickClass = (id: string, i = editor.selected) => {
    setClassId(id);
    if (i !== null && doc.shapes[i] && doc.shapes[i].classId !== id) {
      editLabels(
        {
          ...doc,
          shapes: doc.shapes.map((s, j) =>
            j === i ? { ...s, classId: id } : s,
          ),
        },
        i,
      );
    }
  };

  const setSelectedRect = (r: Rect) => {
    const i = editor.selected;
    if (i !== null) {
      editLabels({
        ...doc,
        shapes: doc.shapes.map((s, j) => (j === i ? { ...s, ...r } : s)),
      });
    }
  };
  const duplicate = () => {
    if (editor.selected !== null && image) {
      const next = duplicateShape(
        doc,
        editor.selected,
        image.width,
        image.height,
      );
      editLabels(next, next.shapes.length - 1);
    }
  };
  const zoom = (dir: 1 | -1) => {
    const next = zoomStep(scale, dir);
    const k = next / scale;
    setView({ scale: next, pan: { x: view.pan.x * k, y: view.pan.y * k } });
  };
  const pickTool = (k: Tool) => {
    if (k === "box" && !current) {
      return;
    }
    if (k === "box") {
      selectShape(null);
    }
    setTool(k);
  };

  // Shortcuts (native.md table, image detail). Re-bound each render to see fresh state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target) || document.querySelector("dialog[open]")) {
        return;
      }
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (mod && key === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }
      if (mod && e.key === "Enter") {
        e.preventDefault();
        void reviewAndNext();
        return;
      }
      if (e.ctrlKey && key === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && !e.altKey) {
        const actions: Record<string, () => void> = {
          "=": () => zoom(1),
          "+": () => zoom(1),
          "-": () => zoom(-1),
          "0": () => setView(FIT_VIEW),
          d: duplicate,
        };
        const act = actions[key];
        if (act) {
          e.preventDefault();
          act();
          return;
        }
      }
      // Arrows nudge the selected box (⇧ for 10 px); with nothing selected they change image.
      if (sel && image && !mod && key.startsWith("arrow")) {
        e.preventDefault();
        const n = e.shiftKey ? 10 : 1;
        const dx = key === "arrowleft" ? -n : key === "arrowright" ? n : 0;
        const dy = key === "arrowup" ? -n : key === "arrowdown" ? n : 0;
        setSelectedRect(moveRect(sel, dx, dy, image.width, image.height));
        return;
      }
      if (key === " " && !e.repeat) {
        e.preventDefault();
        setSpaceHand(true);
        return;
      }
      if (mod || e.altKey || e.shiftKey) {
        return;
      }
      if (key >= "1" && key <= "9") {
        const c = classes[Number(key) - 1];
        if (c) {
          pickClass(c.id);
        }
        return;
      }
      switch (key) {
        case "escape":
          // The box being drawn is LabelCanvas's; here the selection. Images is the ← button only.
          selectShape(null);
          break;
        case "v":
          pickTool("select");
          break;
        case "b":
          pickTool("box");
          break;
        case "h":
          pickTool("hand");
          break;
        case "arrowright":
          step(1);
          break;
        case "arrowleft":
          step(-1);
          break;
        case "backspace":
        case "delete":
          deleteShape(editor.selected);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === " ") {
        setSpaceHand(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKeyUp);

    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  // The Label menu's box items light up only here (menu.rs `NEEDS_DETAIL`).
  useEffect(() => {
    void call("set_menu_context", { detail: true });
    return () => void call("set_menu_context", { detail: false });
  }, []);
  useMenuEvent(MENU.command, (c) => {
    const actions: Record<string, () => void> = {
      show_inspector: toggleInspector,
      tool_select: () => pickTool("select"),
      tool_box: () => pickTool("box"),
      tool_hand: () => pickTool("hand"),
      prev_image: () => step(-1),
      next_image: () => step(1),
      duplicate_box: duplicate,
      delete_box: () => deleteShape(editor.selected),
      mark_reviewed_next: () => void reviewAndNext(),
      mark_not_reviewed: () => void markNotReviewed(),
    };
    const n = /^class_(\d)$/.exec(c);
    const cls = n ? classes[Number(n[1]) - 1] : undefined;
    if (cls) {
      pickClass(cls.id);
    } else {
      actions[c]?.();
    }
  });
  useMenuEvent(MENU.zoom, (z) => {
    if (z === "fit") {
      setView(FIT_VIEW);
    } else {
      zoom(z === "in" ? 1 : -1);
    }
  });

  const stale = error?.code === "STALE_LABELS";
  const l = t.labeling;
  const d = l.detail;
  const activeTool: Tool = spaceHand ? "hand" : current ? tool : "select";
  const canEdit = ready && !broken && !isError && Boolean(image);
  const position = l.positionShort(index + 1, images.length);

  let status: React.ReactNode = (
    <span className={styles.saved} role="status">
      <Icon name="check" size="sm" />
      {l.saved}
    </span>
  );
  // A failed save: the red band over the canvas says it (F13); the head shows nothing.
  if (error) {
    status = null;
  } else if (isSaving || editor.version !== editor.savedVersion) {
    status = (
      <span className={styles.saved} role="status">
        {isSaving ? l.saving : l.edited}
      </span>
    );
  }

  const toolButton = (
    k: Tool,
    icon: "pointer" | "bounding-box" | "hand",
    label: string,
  ) => {
    const noClass = canEdit && k === "box" && !current;
    return (
      <IconButton
        icon={icon}
        label={noClass ? l.boxToolNeedsClass : label}
        className={styles.tool}
        pressed={canEdit && activeTool === k}
        disabled={!canEdit}
        aria-disabled={noClass || undefined}
        onClick={() => pickTool(k)}
      />
    );
  };

  const from = Math.max(
    0,
    Math.min(index - STRIP_BEFORE, images.length - STRIP),
  );
  const strip = images.slice(from, from + STRIP);
  const after = images.length - from - strip.length;

  return (
    <div className={styles.screen}>
      <PageHead>
        <PageBack onClick={() => void close()}>{d.back}</PageBack>
        <div className={styles.fileName}>
          <h2 title={image?.originalName}>{image?.originalName}</h2>
          {canEdit && status}
        </div>
        <div className={styles.spacer} />
        <span className={styles.filterName}>{d.filter(filterName)}</span>
        <span className={styles.position}>{position}</span>
        <IconButton
          icon="chevron-left"
          label={`${l.previous} (←)`}
          disabled={index <= 0}
          onClick={() => step(-1)}
        />
        <IconButton
          icon="chevron-right"
          label={`${l.next} (→)`}
          disabled={index >= images.length - 1}
          onClick={() => step(1)}
        />
      </PageHead>

      <div className={styles.work}>
        <div className={styles.stageWrap}>
          {/* D10: the tools sit in one row over the canvas, never hidden so the row stays put. */}
          <div
            className={styles.toolbar}
            role="toolbar"
            aria-label={l.tools}
            aria-orientation="horizontal"
            onKeyDown={(e) => {
              // ←→ move between the buttons only here; elsewhere they change image (D10-05).
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") {
                return;
              }
              const buttons = [
                ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "button",
                ),
              ];
              const at = buttons.indexOf(e.target as HTMLButtonElement);
              if (at < 0) {
                return;
              }
              e.preventDefault();
              e.stopPropagation();
              const on = buttons.map((b) => !b.disabled);
              buttons[
                toolbarStep(on, at, e.key === "ArrowRight" ? 1 : -1)
              ].focus();
            }}
          >
            {toolButton("select", "pointer", l.selectTool)}
            {toolButton("box", "bounding-box", l.boxTool)}
            {toolButton("hand", "hand", l.handTool)}
            <span className={styles.toolSep} />
            <IconButton
              icon="undo"
              label={`${l.undo} (${MOD}Z)`}
              className={styles.tool}
              disabled={!canEdit || editor.past.length === 0}
              onClick={undo}
            />
            <IconButton
              icon="redo"
              label={`${l.redo} (${windows ? "Ctrl+Y" : "⇧⌘Z"})`}
              className={styles.tool}
              disabled={!canEdit || editor.future.length === 0}
              onClick={redo}
            />
            <div className={styles.spacer} />
            <IconButton
              icon="minus"
              label={`${l.zoomOut} (${MOD}−)`}
              disabled={!canEdit}
              onClick={() => zoom(-1)}
            />
            <span className={styles.zoom} aria-label={l.zoomLevel}>
              {canEdit ? `${Math.round(scale * 100)}%` : "—"}
            </span>
            <IconButton
              icon="plus"
              label={`${l.zoomIn} (${MOD}+)`}
              disabled={!canEdit}
              onClick={() => zoom(1)}
            />
            <Tooltip label={`${l.fitHint} (${MOD}0)`}>
              <button
                type="button"
                className={styles.zoomFit}
                disabled={!canEdit}
                onClick={() => setView(FIT_VIEW)}
              >
                {l.fit}
              </button>
            </Tooltip>
            <span className={styles.toolSep} />
            <IconButton
              icon="sidebar"
              label={`${inspector ? l.hideInspector : l.showInspector} (${windows ? "Ctrl+Alt+I" : "⌥⌘I"})`}
              onClick={toggleInspector}
            />
          </div>
          {isError || broken || !image ? (
            <div className={styles.broken}>
              <EmptyState
                icon="image-off"
                title={l.cannotOpen}
                text={
                  <>
                    {l.cannotOpenText}
                    {path && <MiddlePath path={path} />}
                  </>
                }
                actions={
                  <>
                    <Button
                      icon="trash"
                      disabled={!image}
                      onClick={() => setDeleting(true)}
                    >
                      {l.deleteImage}
                    </Button>
                    <Button
                      variant="primary"
                      icon="refresh"
                      onClick={() => {
                        setBroken(false);
                        void refetch();
                      }}
                    >
                      {l.retry}
                    </Button>
                  </>
                }
              />
            </div>
          ) : ready ? (
            <>
              {error && (
                <div className={styles.band}>
                  <Note
                    tone="danger"
                    actions={
                      <Button onClick={() => void (stale ? reload() : flush())}>
                        {stale ? l.reload : l.retry}
                      </Button>
                    }
                  >
                    {l.saveFailedKept}
                  </Note>
                </div>
              )}
              <LabelCanvas
                src={mediaUrl(session, image.id, { windows })}
                alt={image.originalName}
                width={image.width}
                height={image.height}
                shapes={doc.shapes}
                names={names}
                colors={colors}
                selected={editor.selected}
                tool={activeTool}
                view={view}
                onView={setView}
                onFit={setFit}
                onSelect={selectShape}
                onAdd={(r) => {
                  if (!current) {
                    return;
                  }
                  const res = addShape(doc, {
                    classId: current.id,
                    kind: "box",
                    ...r,
                  });
                  editLabels(res.doc, res.doc.shapes.length - 1);
                }}
                onChange={(i, r) =>
                  editLabels({
                    ...doc,
                    shapes: doc.shapes.map((s, j) =>
                      j === i ? { ...s, ...r } : s,
                    ),
                  })
                }
                onImageError={() => setBroken(true)}
                dashed={untouched}
              />
            </>
          ) : (
            <p className={styles.loading}>{d.loading}</p>
          )}
        </div>

        {inspector && (
          <aside className={styles.panel}>
            {/* D3-18: the panel stays while the next image loads, with a placeholder inside. */}
            {!canEdit ? (
              ready ? (
                <div className={styles.lempty}>
                  <p>{d.cannotEdit}</p>
                </div>
              ) : (
                <div className={styles.panelLoading} aria-hidden="true">
                  <Skeleton width="60%" />
                  <Skeleton />
                  <Skeleton width="80%" />
                </div>
              )
            ) : (
              <>
                <div className={styles.sectionHead}>
                  {d.labels}
                  <span className={styles.count}>
                    {d.boxCount(doc.shapes.length)}
                  </span>
                </div>
                {classes.length === 0 ? (
                  <div className={styles.lempty}>
                    <p>{d.needClass}</p>
                    <div className={styles.pickerAnchor}>
                      <Button icon="tag-plus" onClick={() => setPicker("new")}>
                        {d.newClass}
                      </Button>
                      {picker === "new" && (
                        <ClassPicker
                          session={session}
                          datasetId={dataset.id}
                          classes={classes}
                          onPick={(id) => {
                            setClassId(id);
                            setPicker(null);
                          }}
                          onClose={() => setPicker(null)}
                        />
                      )}
                    </div>
                  </div>
                ) : doc.shapes.length === 0 ? (
                  <div className={styles.lempty}>
                    <Icon name="bounding-box" size="sm" />
                    <p>{d.noBoxes}</p>
                  </div>
                ) : (
                  <div
                    className={styles.rows}
                    role="listbox"
                    aria-label={d.labels}
                  >
                    {doc.shapes.map((s, i) => {
                      const o = originOf(s);
                      const state = untouched.has(i)
                        ? d.notChecked
                        : nr && o !== undefined && !sameBox(s, editor.base[o])
                          ? d.edited
                          : "";
                      return (
                        // Boxes have no ID; the index is the box.
                        <div
                          key={i}
                          role="option"
                          tabIndex={-1}
                          aria-selected={i === editor.selected}
                          className={styles.brow}
                          onClick={() => selectShape(i)}
                          onKeyDown={undefined}
                        >
                          <span className={styles.no}>{i + 1}</span>
                          <div className={styles.pickerAnchor}>
                            <button
                              type="button"
                              className={styles.classButton}
                              aria-expanded={picker === i}
                              onClick={(e) => {
                                e.stopPropagation();
                                selectShape(i);
                                setPicker(picker === i ? null : i);
                              }}
                            >
                              <span
                                className={styles.swatch}
                                style={swatch((colors.get(s.classId) ?? 1) - 1)}
                              />
                              <span className={styles.label}>
                                {names.get(s.classId) ?? "?"}
                              </span>
                              <Icon name="chevron-down" size="sm" />
                            </button>
                            {picker === i && (
                              <ClassPicker
                                session={session}
                                datasetId={dataset.id}
                                classes={classes}
                                current={s.classId}
                                onPick={(id) => {
                                  pickClass(id, i);
                                  setPicker(null);
                                }}
                                onClose={() => setPicker(null)}
                              />
                            )}
                          </div>
                          <span
                            className={`${styles.stt} ${state === d.edited ? styles.sttEdited : ""}`}
                          >
                            {state}
                          </span>
                          <IconButton
                            icon="trash"
                            label={l.deleteBox}
                            className={styles.rowDelete}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteShape(i);
                            }}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {classes.length > 0 && (
                  <div className={styles.addRow}>
                    <Button
                      variant="plain"
                      icon="plus"
                      onClick={() => pickTool("box")}
                    >
                      {d.addBox}
                    </Button>
                    <span>{d.drawHint}</span>
                    <kbd>B</kbd>
                  </div>
                )}
                <dl className={styles.keys}>
                  {d.keys.map(([k, v]) => (
                    <div key={k}>
                      <dt>
                        <kbd>{windows ? (WIN_KEYS[k] ?? k) : k}</kbd>
                      </dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <section className={styles.rev}>
                  <b>{d.review}</b>
                  {nr ? (
                    <>
                      <div className={styles.revState}>
                        <Badge tone="warn">{t.images.chips.nr}</Badge>
                        {!image.human && image.labelState !== "none" && (
                          <span className={styles.muted}>{d.auto}</span>
                        )}
                      </div>
                      <p className={styles.muted}>
                        {doc.shapes.length > 0 ? d.dashedText : d.emptyText}
                      </p>
                      <Button
                        variant="primary"
                        className={styles.revButton}
                        onClick={() => void reviewAndNext()}
                      >
                        {d.markReviewed}
                        <kbd>{windows ? "Ctrl+Enter" : "⌘↵"}</kbd>
                      </Button>
                    </>
                  ) : (
                    <>
                      <div className={styles.revState}>
                        <Badge tone="ok">
                          <Icon name="check" size="sm" />
                          {t.datasets.review.reviewed}
                        </Badge>
                      </div>
                      <p className={styles.muted}>{d.reviewedText}</p>
                      <Button
                        icon="undo"
                        onClick={() => void markNotReviewed()}
                      >
                        {d.markNotReviewed}
                      </Button>
                    </>
                  )}
                </section>
              </>
            )}
          </aside>
        )}
      </div>

      <div className={styles.strip}>
        <span className={styles.stripName}>
          {d.strip(filterName, images.length)}
        </span>
        {strip.map((img) => (
          <button
            key={img.id}
            type="button"
            className={`${styles.thumb} ${img.reviewed ? styles.thumbDone : styles.thumbNr}`}
            aria-current={img.id === imageId || undefined}
            title={img.originalName}
            onClick={() => void go(img.id)}
          >
            <img
              src={mediaUrl(session, img.id, { thumb: true, windows })}
              alt=""
              loading="lazy"
              draggable={false}
            />
          </button>
        ))}
        {after > 0 && (
          <button
            type="button"
            className={styles.more}
            onClick={() => void go(images[from + strip.length]?.id)}
          >
            {d.more(after)} ›
          </button>
        )}
      </div>
      {deleting && image && (
        <DeleteImagesDialog
          session={session}
          datasetId={dataset.id}
          images={[image]}
          onClose={() => setDeleting(false)}
          onDeleted={() => void close()}
        />
      )}
    </div>
  );
}

/** Saves the open image's edits a moment after they stop, one save at a time. `flush` saves
 * now and resolves `false` if that failed (the caller then stays on the image).
 * `flush(true)` is Mark Reviewed: it saves even without edits and writes Reviewed. Other saves
 * keep the image's review mark (`reviewed` ref); a Reviewed image left with no boxes is Empty. */
function useAutosave(session: string, reviewed: React.RefObject<boolean>) {
  const { save, isSaving, error, reset } = useSaveLabels(session);
  const inflight = useRef<Promise<boolean> | null>(null);
  const version = useStore((s) => s.editor.version);
  const savedVersion = useStore((s) => s.editor.savedVersion);

  const flush = useCallback(
    async (mark = false): Promise<boolean> => {
      // Two saves from the same base revision would conflict: wait for the running one.
      while (inflight.current) {
        await inflight.current;
      }
      const e = useStore.getState().editor;
      if (!e.imageId || (!mark && e.version === e.savedVersion)) {
        return true;
      }
      const imageId = e.imageId;
      const empty = e.doc.shapes.length === 0;
      const p = save({
        imageId,
        baseRev: e.baseRev,
        shapes: e.doc.shapes,
        negative: empty && (mark || e.doc.negative || reviewed.current),
        reviewed: mark ? true : null,
      }).then(
        (rev) => {
          useStore.getState().labelsSaved(imageId, rev, e.version);
          return true;
        },
        () => false,
      );
      inflight.current = p;
      const ok = await p;
      inflight.current = null;

      return ok;
    },
    [save, reviewed],
  );

  useEffect(() => {
    if (version === savedVersion) {
      return;
    }
    const timer = setTimeout(() => void flush(), SAVE_DELAY_MS);

    return () => clearTimeout(timer);
  }, [version, savedVersion, flush]);

  return { flush, isSaving, error, reset };
}

/** A path on one line, cut in the middle: the folder shrinks, the file name stays (UI-21 ②). */
function MiddlePath({ path }: Readonly<{ path: string }>) {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  return (
    <span className={styles.path} title={path}>
      <span>{path.slice(0, cut)}</span>
      {path.slice(cut)}
    </span>
  );
}
