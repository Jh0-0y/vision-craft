import { useDeferredValue, useEffect, useState } from "react";

import type { Dataset, ImageItem } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import YoloImport from "@/domain/dataset/components/YoloImport";
import {
  useHideImages,
  useImages,
  usePickAndImport,
} from "@/domain/dataset/queries/dataset";
import LabelingScreen, {
  MARK_NEGATIVE_EVENT,
  typingIn,
} from "@/domain/labeling/components/LabelingScreen";
import { useClasses, useSetNegative } from "@/domain/labeling/queries/labeling";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import {
  type ImageFilter,
  NO_FILTER,
  type StateFilter,
  applyFilter,
  pickState,
  stateDisabled,
  toggleClass,
} from "@/utils/imageFilter";
import { mediaUrl } from "@/utils/media";

import { Menu } from "@tauri-apps/api/menu";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
const STATES: StateFilter[] = ["all", "labeled", "none", "negative"];

export default function ImageGrid({
  session,
  dataset,
}: Readonly<{ session: string; dataset: Dataset }>) {
  // hooks
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ImageFilter>(NO_FILTER);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [refused, setRefused] = useState(0);
  /** Open image, and the list it was opened from (kept while labels change the filter result). */
  const [opened, setOpened] = useState<{ id: string; ids: string[] } | null>(
    null,
  );

  // queries
  const { images, isLoading } = useImages(
    session,
    dataset.id,
    useDeferredValue(search),
  );
  const { classes } = useClasses(session, dataset.id);
  const { pickAndImport, isLoading: isPicking } = usePickAndImport();
  const { hide, isLoading: isHiding } = useHideImages(session);
  const { setNegative } = useSetNegative(session);

  const shown = applyFilter(images, filter);
  const visibleSelected = shown.filter((i) => selected.has(i.id));
  const counts: Record<StateFilter, number> = {
    all: dataset.imageCount,
    labeled: dataset.labeledCount,
    negative: dataset.negativeCount,
    none: dataset.imageCount - dataset.labeledCount - dataset.negativeCount,
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  const open = (id: string) => setOpened({ id, ids: shown.map((i) => i.id) });

  /** Marks the images negative, or unmarks them when all already are (⇧N toggles). */
  const markNegative = (targets: ImageItem[]) => {
    if (targets.length === 0) {
      return;
    }
    setNegative(
      {
        datasetId: dataset.id,
        imageIds: targets.map((i) => i.id),
        negative: !targets.every((i) => i.labelState === "negative"),
      },
      { onSuccess: (r) => setRefused(r.refused) },
    );
  };

  const showMenu = async (img: ImageItem) => {
    const targets = selected.has(img.id) ? visibleSelected : [img];
    const allNegative = targets.every((i) => i.labelState === "negative");
    const menu = await Menu.new({
      items: [
        {
          id: "negative",
          text: allNegative
            ? t.datasets.unmarkNegative
            : t.datasets.markNegative,
          accelerator: "Shift+N",
          // Boxes and negative never go together.
          enabled:
            allNegative || targets.some((i) => i.labelState !== "labeled"),
          action: () => markNegative(targets),
        },
        {
          id: "hide",
          text: t.datasets.hide,
          action: () =>
            hide({ datasetId: dataset.id, imageIds: targets.map((i) => i.id) }),
        },
      ],
    });
    await menu.popup();
  };

  // ⇧N and the menu bar item act on the selection while the list is showing.
  useEffect(() => {
    if (opened) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.shiftKey && e.key.toLowerCase() === "n") {
        markNegative(visibleSelected);
      } else if (e.key === "Enter" && visibleSelected.length > 0) {
        open(visibleSelected[0].id);
      }
    };
    window.addEventListener("keydown", onKey);
    const unlisten = getCurrentWebviewWindow().listen(MARK_NEGATIVE_EVENT, () =>
      markNegative(visibleSelected),
    );

    return () => {
      window.removeEventListener("keydown", onKey);
      void unlisten.then((fn) => fn());
    };
  });

  if (opened) {
    const byId = new Map(images.map((i) => [i.id, i]));

    return (
      <LabelingScreen
        session={session}
        dataset={dataset}
        images={opened.ids.flatMap((id) => byId.get(id) ?? [])}
        imageId={opened.id}
        onOpen={(id) => setOpened({ ...opened, id })}
        onClose={() => setOpened(null)}
      />
    );
  }

  const filtering = filter !== NO_FILTER;

  return (
    <>
      <div className={styles.toolbar}>
        <h1>{dataset.name}</h1>
        <button
          type="button"
          disabled={isPicking}
          onClick={() => pickAndImport(dataset.id)}
        >
          {t.datasets.importImages}
        </button>
        <YoloImport datasetId={dataset.id} classes={classes} />
        <input
          type="search"
          aria-label={t.datasets.search}
          placeholder={t.datasets.search}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {visibleSelected.length > 0 && (
          <button
            type="button"
            disabled={isHiding}
            onClick={() =>
              hide(
                {
                  datasetId: dataset.id,
                  imageIds: visibleSelected.map((i) => i.id),
                },
                { onSuccess: () => setSelected(new Set()) },
              )
            }
          >
            {t.datasets.hideSelected(visibleSelected.length)}
          </button>
        )}
      </div>
      <div className={styles.toolbar}>
        <span role="radiogroup">
          {STATES.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={filter.state === s}
              disabled={stateDisabled(filter, s)}
              title={
                s === "labeled"
                  ? t.datasets.filter.labeledHint
                  : s === "negative"
                    ? t.datasets.filter.negativeHint
                    : undefined
              }
              onClick={() => setFilter(pickState(filter, s))}
            >
              {t.datasets.filter[s]} {counts[s]}
            </button>
          ))}
        </span>
        <details className={styles.classMenu}>
          <summary>
            {filter.classIds.length === 0
              ? t.datasets.filter.allClasses
              : t.datasets.filter.classes(filter.classIds.length)}
          </summary>
          <ul>
            {classes.map((c) => (
              <li key={c.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={filter.classIds.includes(c.id)}
                    onChange={() => setFilter(toggleClass(filter, c.id))}
                  />
                  {c.name} {c.imageCount}
                </label>
              </li>
            ))}
          </ul>
        </details>
        {filtering && (
          <button type="button" onClick={() => setFilter(NO_FILTER)}>
            {t.datasets.filter.clear}
          </button>
        )}
      </div>
      {refused > 0 && (
        <p role="status">
          {t.datasets.negativeRefused(refused)}{" "}
          <button type="button" onClick={() => setRefused(0)}>
            {t.errors.dismiss}
          </button>
        </p>
      )}
      {!isLoading && shown.length === 0 ? (
        filtering && images.length > 0 ? (
          <p>
            {t.datasets.filter.noResults}{" "}
            <button type="button" onClick={() => setFilter(NO_FILTER)}>
              {t.datasets.filter.clear}
            </button>
          </p>
        ) : (
          <p>{search ? t.datasets.noMatches : t.datasets.noImages}</p>
        )
      ) : (
        <div className={styles.grid}>
          {shown.map((img) => (
            <figure
              key={img.id}
              className={`${styles.cell} ${selected.has(img.id) ? styles.selected : ""}`}
              onContextMenu={(e) => {
                e.preventDefault();
                void showMenu(img);
              }}
            >
              <button
                type="button"
                aria-pressed={selected.has(img.id)}
                onClick={() => toggle(img.id)}
                onDoubleClick={() => open(img.id)}
              >
                <img
                  src={mediaUrl(session, img.id, { thumb: true, windows })}
                  alt={img.originalName}
                  loading="lazy"
                  width={img.width}
                  height={img.height}
                />
              </button>
              <figcaption title={img.originalName}>
                {img.originalName}
                <br />
                {t.datasets.filter[img.labelState]}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
      <p>{t.datasets.filter.result(shown.length)}</p>
    </>
  );
}
