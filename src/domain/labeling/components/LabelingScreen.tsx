import { useCallback, useEffect, useRef, useState } from "react";

import type { Dataset, ImageItem } from "@/domain/dataset/apis/dataset.dto";
import ClassPanel from "@/domain/labeling/components/ClassPanel";
import LabelCanvas, {
  type Tool,
} from "@/domain/labeling/components/LabelCanvas";
import styles from "@/domain/labeling/components/Labeling.module.css";
import {
  useClasses,
  useLabels,
  useSaveLabels,
} from "@/domain/labeling/queries/labeling";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useStore } from "@/shared/store/rootStore";
import { addShape, stepIndex } from "@/utils/labelEdit";
import { mediaUrl } from "@/utils/media";

import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
/** Edits are saved this long after the last change, and when leaving the image. */
const SAVE_DELAY_MS = 1_000;
const NOTICE_MS = 4_000;
/** `menu::MARK_NEGATIVE` in src-tauri/src/app/menu.rs. */
export const MARK_NEGATIVE_EVENT = "menu://mark-negative";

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
  const [broken, setBroken] = useState(false);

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

  const index = images.findIndex((i) => i.id === imageId);
  const image = images[index];
  const ready = editor.imageId === imageId;
  const doc = editor.doc;
  const current = classes.find((c) => c.id === classId) ?? classes[0];
  const names = new Map(classes.map((c) => [c.id, c.name]));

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
      if (e.ctrlKey && key === "y") {
        e.preventDefault();
        redo();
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
    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => {
    const unlisten = getCurrentWebviewWindow().listen(MARK_NEGATIVE_EVENT, () =>
      toggleNegative(),
    );

    return () => {
      void unlisten.then((fn) => fn());
    };
  });

  const stale = error?.code === "STALE_LABELS";
  let status = t.labeling.saved;
  if (isSaving) {
    status = t.labeling.saving;
  } else if (error) {
    status = t.labeling.saveFailed;
  } else if (editor.version !== editor.savedVersion) {
    status = t.labeling.edited;
  }

  return (
    <div className={styles.screen}>
      <div className={styles.toolbar}>
        <button type="button" onClick={() => void close()}>
          {t.labeling.back}
        </button>
        <span>{image?.originalName}</span>
        <span>{t.labeling.position(index + 1, images.length)}</span>
        <button
          type="button"
          disabled={index <= 0}
          onClick={() => step(-1)}
          aria-label={t.labeling.previous}
          title={t.labeling.previous}
        >
          ←
        </button>
        <button
          type="button"
          disabled={index >= images.length - 1}
          onClick={() => step(1)}
          aria-label={t.labeling.next}
          title={t.labeling.next}
        >
          →
        </button>
        <button type="button" onClick={() => step(1, true)}>
          {t.labeling.nextUnlabeled}
        </button>
        <span role="radiogroup">
          {(["select", "box"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={tool === k}
              onClick={() => setTool(k)}
            >
              {k === "select" ? t.labeling.selectTool : t.labeling.boxTool}
            </button>
          ))}
        </span>
        <button
          type="button"
          disabled={editor.past.length === 0}
          onClick={undo}
        >
          {t.labeling.undo}
        </button>
        <button
          type="button"
          disabled={editor.future.length === 0}
          onClick={redo}
        >
          {t.labeling.redo}
        </button>
        <span role="status">
          {notice ? (
            <>
              {t.labeling.negativeCleared}{" "}
              <button
                type="button"
                onClick={() => {
                  undo();
                  setNotice(false);
                }}
              >
                {t.labeling.undo} ⌘Z
              </button>
            </>
          ) : (
            status
          )}
        </span>
        {error &&
          (stale ? (
            <button type="button" onClick={() => void reload()}>
              {t.labeling.reload}
            </button>
          ) : (
            <button type="button" onClick={() => void flush()}>
              {t.labeling.retry}
            </button>
          ))}
      </div>

      <div className={styles.body}>
        {isError || broken || !image ? (
          <p>{t.labeling.cannotOpen}</p>
        ) : (
          ready && (
            <div className={styles.canvasWrap}>
              {doc.negative && (
                <span className={styles.badge}>{t.labeling.negative}</span>
              )}
              <LabelCanvas
                src={mediaUrl(session, image.id, { windows })}
                alt={image.originalName}
                width={image.width}
                height={image.height}
                shapes={doc.shapes}
                names={names}
                selected={editor.selected}
                tool={current ? tool : "select"}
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
              />
            </div>
          )
        )}

        <aside className={styles.panel}>
          <section className={styles.panelSection}>
            <h2>{t.labeling.boxes}</h2>
            {doc.negative ? (
              <>
                <p>{t.labeling.negativePanel}</p>
                <button type="button" onClick={toggleNegative}>
                  {t.labeling.unmark} ⇧N
                </button>
                <p>{t.labeling.drawUnmarks}</p>
              </>
            ) : doc.shapes.length === 0 ? (
              <>
                <p>{t.labeling.noBoxes}</p>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={toggleNegative}
                  title="⇧N"
                >
                  {t.labeling.markNegative}
                </button>{" "}
                <kbd>⇧N</kbd>
              </>
            ) : (
              <ul className={styles.boxList}>
                {doc.shapes.map((s, i) => (
                  // Boxes have no ID; the index is the box.
                  <li key={i}>
                    <button
                      type="button"
                      aria-pressed={i === editor.selected}
                      onClick={() => selectShape(i)}
                    >
                      {names.get(s.classId) ?? "?"} · {Math.round(s.w)}×
                      {Math.round(s.h)}
                    </button>
                    <button
                      type="button"
                      aria-label={t.labeling.deleteBox}
                      onClick={() =>
                        editLabels(
                          {
                            ...doc,
                            shapes: doc.shapes.filter((_, j) => j !== i),
                          },
                          null,
                        )
                      }
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <ClassPanel
            session={session}
            datasetId={dataset.id}
            classes={classes}
            current={current?.id}
            onPick={pickClass}
            beforeRewrite={flush}
            afterRewrite={() => void reload()}
          />
        </aside>
      </div>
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
