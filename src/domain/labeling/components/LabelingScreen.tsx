import { useCallback, useEffect, useRef, useState } from "react";

import type { Dataset, ImageItem } from "@/domain/dataset/apis/dataset.dto";
import ClassManager from "@/domain/labeling/components/ClassManager";
import ClassPanel, { swatch } from "@/domain/labeling/components/ClassPanel";
import LabelCanvas, {
  FIT_VIEW,
  type Tool,
  type View,
} from "@/domain/labeling/components/LabelCanvas";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  useClasses,
  useLabels,
  useSaveLabels,
  useSetReviewed,
} from "@/domain/labeling/queries/labeling";
import call from "@/shared/api";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { EmptyState, Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { Select } from "@/shared/components/ui/Field";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { useStore } from "@/shared/store/rootStore";
import {
  type Rect,
  addShape,
  duplicateShape,
  moveRect,
  stepIndex,
  zoomStep,
} from "@/utils/labelEdit";
import { reviewState } from "@/utils/imageFilter";
import { mediaUrl } from "@/utils/media";

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
/** Edits are saved this long after the last change, and when leaving the image. */
const SAVE_DELAY_MS = 1_000;
const NOTICE_MS = 4_000;

/** True when a key press belongs to a text field, not to a shortcut. */
export function typingIn(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    target.closest("input, textarea, select, [contenteditable]") !== null
  );
}

/** S06: label one image at a time. `images` is the list the screen was opened from. */
export default function LabelingScreen({
  session,
  dataset,
  images,
  imageId,
  onOpen,
  onClose,
}: Readonly<{
  session: string;
  dataset: Dataset;
  images: ImageItem[];
  imageId: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}>) {
  // hooks
  const { t } = useI18n();
  const [tool, setTool] = useState<Tool>("box");
  const [classId, setClassId] = useState<string>();
  const [notice, setNotice] = useState(false);
  /** After ⌘↵: "reviewed, N left" or "all reviewed", shown in the status line for a moment. */
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  /** Editor version when the image was marked unreviewed here; later edits review it again. */
  const [since, setSince] = useState(0);
  const [broken, setBroken] = useState(false);
  const [view, setView] = useState<View>(FIT_VIEW);
  const [fit, setFit] = useState(1);
  const [spaceHand, setSpaceHand] = useState(false);
  const [managing, setManaging] = useState(false);
  // The inspector starts folded below 1280 px wide (native.md); the toggle overrides.
  const [inspector, setInspector] = useState(() => window.innerWidth >= 1280);

  // store
  const editor = useStore((s) => s.editor);
  const openLabels = useStore((s) => s.openLabels);
  const closeLabels = useStore((s) => s.closeLabels);
  const editLabels = useStore((s) => s.editLabels);
  const undo = useStore((s) => s.undoLabels);
  const redo = useStore((s) => s.redoLabels);
  const selectShape = useStore((s) => s.selectShape);

  // queries
  const { labels, isError, refetch } = useLabels(session, imageId);
  const { classes } = useClasses(session, dataset.id);
  const { flush, isSaving, error, reset } = useAutosave(session);
  const { setReviewed } = useSetReviewed(session);

  const index = images.findIndex((i) => i.id === imageId);
  const image = images[index];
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

  // Leaving without the back button (another dataset picked): save what is left and close, so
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

  useEffect(() => {
    if (!reviewMsg) {
      return;
    }
    const timer = setTimeout(() => setReviewMsg(null), NOTICE_MS);

    return () => clearTimeout(timer);
  }, [reviewMsg]);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = setTimeout(() => setNotice(false), NOTICE_MS);

    return () => clearTimeout(timer);
  }, [notice]);

  /** Reads the saved labels again, dropping edits (after a conflict or a class rewrite). */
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
      setSince(0);
      reset();
      onOpen(id);
    }
  };
  const step = (dir: 1 | -1, unlabeledOnly = false) => {
    const i = stepIndex(
      images.map((img) => img.labelState),
      index,
      dir,
      unlabeledOnly,
    );
    void go(i === null ? undefined : images[i].id);
  };
  const close = async () => {
    if (await flush()) {
      closeLabels();
      onClose();
    }
  };

  // A person's edit since opening (or since "mark unreviewed") reviews the image once saved.
  const labeled = doc.negative || doc.shapes.length > 0;
  const review: "none" | "unreviewed" | "reviewed" = !ready
    ? image
      ? reviewState(image)
      : "none"
    : !labeled
      ? "none"
      : image?.reviewed || editor.version > since
        ? "reviewed"
        : "unreviewed";

  /** ⌘↵: marks this image reviewed and goes to the next unreviewed one in the list. */
  const reviewAndNext = async () => {
    if (!image || review === "none" || !(await flush())) {
      return;
    }
    if (!image.reviewed) {
      setReviewed({
        datasetId: dataset.id,
        imageIds: [image.id],
        reviewed: true,
      });
    }
    const rest = images.filter(
      (img) => img.id !== image.id && reviewState(img) === "unreviewed",
    );
    const next = rest.find((img) => images.indexOf(img) > index) ?? rest.at(0);
    const r = t.labeling.review;
    setReviewMsg(
      next
        ? `${r.done} · ${r.remaining(rest.length)}`
        : `${r.allDone} · ${r.allDoneText}`,
    );
    void go(next?.id);
  };
  const markUnreviewed = async () => {
    if (image && (await flush())) {
      setReviewed({
        datasetId: dataset.id,
        imageIds: [image.id],
        reviewed: false,
      });
      setSince(useStore.getState().editor.version);
    }
  };

  const toggleNegative = () => {
    if (ready && doc.shapes.length === 0) {
      editLabels({ shapes: [], negative: !doc.negative });
    }
  };
  const deleteSelected = () => {
    if (editor.selected !== null) {
      editLabels(
        { ...doc, shapes: doc.shapes.filter((_, i) => i !== editor.selected) },
        null,
      );
    }
  };
  const pickClass = (id: string) => {
    setClassId(id);
    const sel = editor.selected;
    if (sel !== null && doc.shapes[sel]?.classId !== id) {
      editLabels({
        ...doc,
        shapes: doc.shapes.map((s, i) =>
          i === sel ? { ...s, classId: id } : s,
        ),
      });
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

  // Shortcuts (wireframe shortcuts.md, Labeling column). Re-bound each render to see fresh state.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target)) {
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
      if (mod || e.altKey) {
        return;
      }
      if (e.shiftKey) {
        if (key === "n") {
          toggleNegative();
        } else if (e.key === "ArrowRight") {
          step(1, true);
        }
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
          void close();
          break;
        case "v":
          setTool("select");
          break;
        case "b":
          setTool("box");
          break;
        case "h":
          setTool("hand");
          break;
        case "arrowright":
        case "d":
          step(1);
          break;
        case "arrowleft":
        case "a":
          step(-1);
          break;
        case "backspace":
        case "delete":
          deleteSelected();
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
      show_inspector: () => setInspector((v) => !v),
      tool_select: () => setTool("select"),
      tool_box: () => setTool("box"),
      tool_hand: () => setTool("hand"),
      prev_image: () => step(-1),
      next_image: () => step(1),
      duplicate_box: duplicate,
      delete_box: deleteSelected,
      manage_classes: () => setManaging(true),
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
  const activeTool: Tool = spaceHand ? "hand" : current ? tool : "select";
  const canEdit = ready && !broken && !isError && Boolean(image);

  let status = (
    <span className={styles.saved} role="status">
      <Icon name="check" size="sm" />
      {l.saved}
    </span>
  );
  if (reviewMsg) {
    status = (
      <span className={styles.saved} role="status">
        <Icon name="check" size="sm" />
        {reviewMsg}
      </span>
    );
  } else if (notice) {
    status = (
      <span className={styles.saved} role="status">
        {l.negativeCleared}
        <button
          type="button"
          className={styles.inlineButton}
          onClick={() => {
            undo();
            setNotice(false);
          }}
        >
          {l.undo} ⌘Z
        </button>
      </span>
    );
  } else if (error) {
    status = (
      <span className={styles.failed} role="alert">
        <Icon name="alert-circle" size="sm" />
        {l.saveFailed}
        <button
          type="button"
          className={styles.inlineButton}
          onClick={() => void (stale ? reload() : flush())}
        >
          {stale ? l.reload : l.retry}
        </button>
      </span>
    );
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
  ) => (
    <IconButton
      icon={icon}
      label={label}
      pressed={canEdit && activeTool === k}
      disabled={!canEdit || (k === "box" && !current)}
      onClick={() => setTool(k)}
    />
  );

  return (
    <div className={styles.screen}>
      <div className={styles.bar} role="toolbar" aria-label={l.tools}>
        <Button variant="plain" icon="arrow-left" onClick={() => void close()}>
          {l.list}
        </Button>
        <div className={styles.sep} />
        <div className={styles.fileName}>
          <b title={image?.originalName}>{image?.originalName}</b>
          <span>{l.positionShort(index + 1, images.length)}</span>
        </div>
        {canEdit && status}
        <div className={styles.spacer} />
        <div className={styles.group}>
          {toolButton("select", "pointer", l.selectTool)}
          {toolButton("box", "bounding-box", l.boxTool)}
          {toolButton("hand", "hand", l.handTool)}
        </div>
        <div className={styles.sep} />
        <div className={styles.group}>
          <IconButton
            icon="zoom-out"
            label={l.zoomOut}
            disabled={!canEdit}
            onClick={() => zoom(-1)}
          />
          <span className={styles.zoom} aria-label={l.zoomLevel}>
            {Math.round(scale * 100)}%
          </span>
          <IconButton
            icon="zoom-in"
            label={l.zoomIn}
            disabled={!canEdit}
            onClick={() => zoom(1)}
          />
          <Button
            variant="plain"
            title={l.fitHint}
            disabled={!canEdit}
            onClick={() => setView(FIT_VIEW)}
          >
            {l.fit}
          </Button>
        </div>
        <div className={styles.sep} />
        <div className={styles.group}>
          <IconButton
            icon="undo"
            label={`${l.undo} (⌘Z)`}
            disabled={editor.past.length === 0}
            onClick={undo}
          />
          <IconButton
            icon="redo"
            label={`${l.redo} (⇧⌘Z)`}
            disabled={editor.future.length === 0}
            onClick={redo}
          />
        </div>
        <div className={styles.sep} />
        <div className={styles.group}>
          <Button
            icon="chevron-left"
            className={styles.navButton}
            aria-label={`${l.previous} (←)`}
            title={`${l.previous} (←)`}
            disabled={index <= 0}
            onClick={() => step(-1)}
          >
            <span className={styles.navLabel}>{l.previousShort}</span>
          </Button>
          <Button
            className={styles.navButton}
            aria-label={`${l.next} (→)`}
            title={`${l.next} (→) · ${l.nextUnlabeled} (⇧→)`}
            disabled={index >= images.length - 1}
            onClick={() => step(1)}
          >
            <span className={styles.navLabel}>{l.nextShort}</span>
            <Icon name="chevron-right" size="sm" />
          </Button>
        </div>
        <IconButton
          icon="sidebar"
          label={inspector ? l.hideInspector : l.showInspector}
          pressed={inspector}
          onClick={() => setInspector(!inspector)}
        />
      </div>

      <div className={styles.work}>
        <div className={styles.stageWrap}>
          {isError || broken || !image ? (
            <div className={styles.broken}>
              <EmptyState
                icon="image-off"
                title={l.cannotOpen}
                text={l.cannotOpenText}
                actions={
                  <>
                    <Button icon="arrow-left" onClick={() => void close()}>
                      {l.back}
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
          ) : (
            ready && (
              <>
                {doc.negative && (
                  <span className={styles.negativeBadge}>{l.negative}</span>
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
                    setNotice(res.clearedNegative);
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
                  dashed={review === "unreviewed"}
                />
              </>
            )
          )}
          <div className={styles.status}>
            {image && canEdit ? (
              <span>{l.imageSize(image.width, image.height)}</span>
            ) : (
              <span>
                {image?.originalName} ·{" "}
                {l.positionShort(index + 1, images.length)}
              </span>
            )}
            <span className={styles.spacer} />
            <span>{canEdit ? l.hint : l.otherImages}</span>
          </div>
        </div>

        {inspector && canEdit && (
          <aside className={styles.inspector}>
            <section className={styles.section}>
              {review === "unreviewed" ? (
                <>
                  <span className={`${styles.pill} ${styles.warnPill}`}>
                    {t.datasets.review.unreviewed}
                  </span>
                  <p className={styles.muted}>
                    {l.review.unreviewedText(doc.shapes.length)}
                  </p>
                  <Button
                    variant="primary"
                    title="⌘↵"
                    onClick={() => void reviewAndNext()}
                  >
                    {l.review.reviewAndNext} ⌘↵
                  </Button>
                </>
              ) : review === "reviewed" ? (
                <>
                  <span className={`${styles.pill} ${styles.okPill}`}>
                    <Icon name="check" size="sm" />
                    {t.datasets.review.reviewed}
                  </span>
                  <p className={styles.muted}>{l.review.reviewedText}</p>
                  <Button variant="plain" onClick={() => void markUnreviewed()}>
                    {l.review.revert}
                  </Button>
                </>
              ) : (
                <p className={styles.muted}>{l.review.noneText}</p>
              )}
              <p className={styles.muted}>
                <kbd>⌘↵</kbd> {l.review.shortcut}
              </p>
            </section>
            <ClassPanel
              classes={classes}
              current={current?.id}
              onPick={pickClass}
              onManage={() => setManaging(true)}
            />
            {sel && (
              <section className={styles.section}>
                <div className={styles.sectionHead}>{l.selectedBox}</div>
                <label className={styles.field}>
                  <span>{l.boxClass}</span>
                  <Select
                    value={sel.classId}
                    onChange={(e) => pickClass(e.target.value)}
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
                <div className={styles.field}>
                  <span>{l.boxRect}</span>
                  <RectFields
                    rect={sel}
                    onChange={(r) => {
                      // Keep the box inside the image and at least 1 px.
                      const w = Math.max(1, Math.min(r.w, image.width));
                      const h = Math.max(1, Math.min(r.h, image.height));
                      setSelectedRect(
                        moveRect(
                          { ...r, w, h },
                          0,
                          0,
                          image.width,
                          image.height,
                        ),
                      );
                    }}
                  />
                </div>
                <div className={styles.pair}>
                  <Button icon="copy" title="⌘D" onClick={duplicate}>
                    {l.duplicate}
                  </Button>
                  <Button
                    variant="danger"
                    icon="trash"
                    title="⌫"
                    onClick={deleteSelected}
                  >
                    {l.delete}
                  </Button>
                </div>
              </section>
            )}
            <section className={styles.section}>
              <div className={styles.sectionHead}>
                {l.boxes}
                <span className={styles.count}>{doc.shapes.length}</span>
              </div>
              {doc.negative ? (
                <>
                  <Note>
                    {l.negativePanel}. {l.drawUnmarks}
                  </Note>
                  <Button onClick={toggleNegative} title="⇧N">
                    {l.unmark}
                  </Button>
                </>
              ) : doc.shapes.length === 0 ? (
                <>
                  <p className={styles.muted}>{l.noBoxes}</p>
                  <Button icon="image-off" onClick={toggleNegative} title="⇧N">
                    {l.markNegative}
                  </Button>
                </>
              ) : (
                <div className={styles.rows}>
                  {doc.shapes.map((s, i) => (
                    // Boxes have no ID; the index is the box.
                    <button
                      key={i}
                      type="button"
                      className={styles.row}
                      aria-pressed={i === editor.selected}
                      onClick={() => selectShape(i)}
                    >
                      <span
                        className={styles.swatch}
                        style={swatch((colors.get(s.classId) ?? 1) - 1)}
                      />
                      <span className={styles.label}>
                        {names.get(s.classId) ?? "?"}
                      </span>
                      <span className={styles.count}>
                        {Math.round(s.w)} × {Math.round(s.h)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </aside>
        )}
      </div>
      {managing && (
        <ClassManager
          session={session}
          datasetId={dataset.id}
          datasetName={dataset.name}
          classes={classes}
          onPick={pickClass}
          beforeRewrite={flush}
          afterRewrite={() => void reload()}
          onClose={() => setManaging(false)}
        />
      )}
    </div>
  );
}

/** x, y, w, h of the selected box; a field applies on ↩ or when it loses focus. */
function RectFields({
  rect,
  onChange,
}: Readonly<{ rect: Rect; onChange: (r: Rect) => void }>) {
  return (
    <div className={styles.rect}>
      {(["x", "y", "w", "h"] as const).map((k) => (
        <label key={k} className={styles.number}>
          <i>{k}</i>
          <input
            // Remount on outside changes (drag, undo) so the field shows the new value.
            key={Math.round(rect[k])}
            type="number"
            inputMode="numeric"
            defaultValue={Math.round(rect[k])}
            onBlur={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v !== Math.round(rect[k])) {
                onChange({ ...rect, [k]: v });
              } else {
                e.target.value = String(Math.round(rect[k]));
              }
            }}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </label>
      ))}
    </div>
  );
}

/** Saves the open image's edits a moment after they stop, one save at a time. `flush` saves
 * now and resolves `false` if that failed (the caller then stays on the image). */
function useAutosave(session: string) {
  const { save, isSaving, error, reset } = useSaveLabels(session);
  const inflight = useRef<Promise<boolean> | null>(null);
  const version = useStore((s) => s.editor.version);
  const savedVersion = useStore((s) => s.editor.savedVersion);

  const flush = useCallback(async (): Promise<boolean> => {
    // Two saves from the same base revision would conflict: wait for the running one.
    while (inflight.current) {
      await inflight.current;
    }
    const e = useStore.getState().editor;
    if (!e.imageId || e.version === e.savedVersion) {
      return true;
    }
    const imageId = e.imageId;
    const p = save({
      imageId,
      baseRev: e.baseRev,
      shapes: e.doc.shapes,
      negative: e.doc.negative,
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
  }, [save]);

  useEffect(() => {
    if (version === savedVersion) {
      return;
    }
    const timer = setTimeout(() => void flush(), SAVE_DELAY_MS);

    return () => clearTimeout(timer);
  }, [version, savedVersion, flush]);

  return { flush, isSaving, error, reset };
}
