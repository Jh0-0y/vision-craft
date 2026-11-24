import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

import type {
  Dataset,
  ImageItem,
  YoloPreview,
} from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import YoloImport from "@/domain/dataset/components/YoloImport";
import {
  useHideImages,
  useImages,
  usePickAndImport,
  usePickYoloFolder,
} from "@/domain/dataset/queries/dataset";
import LabelingScreen, {
  typingIn,
} from "@/domain/labeling/components/LabelingScreen";
import { useClasses, useSetNegative } from "@/domain/labeling/queries/labeling";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { EmptyState, Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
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

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
const STATES: StateFilter[] = ["all", "labeled", "none", "negative"];

export default function ImageGrid({
  session,
  dataset,
  overlay,
  onImportVideo,
}: Readonly<{
  session: string;
  dataset: Dataset;
  /** Starts S04 for this dataset; the flow lives above the grid. */
  onImportVideo: () => void;
  /** Drop highlight (H03), laid over the list area below the list tools. */
  overlay?: ReactNode;
}>) {
  // hooks
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ImageFilter>(NO_FILTER);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [refused, setRefused] = useState(0);
  // `n` remounts the sheet when another folder is picked.
  const [yolo, setYolo] = useState<{ n: number; preview: YoloPreview } | null>(
    null,
  );
  const searchRef = useRef<HTMLInputElement>(null);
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
  const { pickYoloFolder, isReading } = usePickYoloFolder();

  const pickYolo = () =>
    pickYoloFolder(dataset.id, {
      onSuccess: (p) =>
        p && setYolo((y) => ({ n: (y?.n ?? 0) + 1, preview: p })),
    });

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
        { id: "open", text: t.datasets.openImage, action: () => open(img.id) },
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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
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

    return () => window.removeEventListener("keydown", onKey);
  });
  // The labeling screen handles the menu's negative item while it is open.
  useMenuEvent(
    MENU.markNegative,
    () => !opened && markNegative(visibleSelected),
  );
  useMenuEvent(MENU.importImages, () => pickAndImport(dataset.id));
  useMenuEvent(MENU.importYolo, () => !opened && pickYolo());

  if (opened) {
    const byId = new Map(images.map((i) => [i.id, i]));

    return (
      <>
        <LabelingScreen
          session={session}
          dataset={dataset}
          images={opened.ids.flatMap((id) => byId.get(id) ?? [])}
          imageId={opened.id}
          onOpen={(id) => setOpened({ ...opened, id })}
          onClose={() => setOpened(null)}
        />
        {overlay}
      </>
    );
  }

  const filtering = filter !== NO_FILTER;

  const classMenu = async () => {
    const menu = await Menu.new({
      items:
        classes.length === 0
          ? [{ id: "none", text: t.datasets.filter.allClasses, enabled: false }]
          : classes.map((c) => ({
              id: c.id,
              text: `${c.name}  ${c.imageCount}`,
              checked: filter.classIds.includes(c.id),
              action: () => setFilter((f) => toggleClass(f, c.id)),
            })),
    });
    await menu.popup();
  };

  const importMenu = async () => {
    const menu = await Menu.new({
      items: [
        {
          id: "images",
          text: t.datasets.importImages,
          enabled: !isPicking,
          action: () => pickAndImport(dataset.id),
        },
        {
          id: "yolo",
          text: t.datasets.yolo.open,
          enabled: !isReading,
          action: pickYolo,
        },
        { id: "video", text: t.video.open, action: onImportVideo },
      ],
    });
    await menu.popup();
  };

  const emptyDataset = !isLoading && images.length === 0 && !search;

  return (
    <>
      {!emptyDataset && (
        <div
          className={styles.listHead}
          role="toolbar"
          aria-label={t.datasets.listTools}
        >
          <Segmented
            label={t.datasets.stateFilter}
            value={filter.state}
            onChange={(s) => setFilter(pickState(filter, s))}
            options={STATES.map((s) => ({
              value: s,
              label: `${t.datasets.filter[s]} ${counts[s].toLocaleString()}`,
              disabled: stateDisabled(filter, s),
              title:
                s === "labeled"
                  ? t.datasets.filter.labeledHint
                  : s === "negative"
                    ? t.datasets.filter.negativeHint
                    : undefined,
            }))}
          />
          <Button
            icon="tag"
            aria-haspopup="menu"
            className={filter.classIds.length > 0 ? styles.on : undefined}
            onClick={() => void classMenu()}
          >
            {filter.classIds.length === 0
              ? t.datasets.filter.allClasses
              : t.datasets.filter.classes(filter.classIds.length)}
            <Icon name="chevron-down" size="sm" />
          </Button>
          {filtering && (
            <IconButton
              icon="close"
              label={t.datasets.filter.clear}
              onClick={() => setFilter(NO_FILTER)}
            />
          )}
          <div className={styles.spacer} />
          {visibleSelected.length > 0 && (
            <Button
              variant="plain"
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
            </Button>
          )}
          <label className={styles.search}>
            <Icon name="search" size="sm" />
            <input
              ref={searchRef}
              type="search"
              aria-label={t.datasets.search}
              placeholder={t.datasets.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {!search && <kbd>⌘F</kbd>}
          </label>
          <Button
            variant="primary"
            icon="plus"
            aria-haspopup="menu"
            onClick={() => void importMenu()}
          >
            {t.datasets.importMenu}
            <Icon name="chevron-down" size="sm" />
          </Button>
        </div>
      )}
      <div className={styles.listArea}>
        {refused > 0 && (
          <div className={styles.notice}>
            <Note tone="warning">
              {t.datasets.negativeRefused(refused)}{" "}
              <Button variant="plain" onClick={() => setRefused(0)}>
                {t.errors.dismiss}
              </Button>
            </Note>
          </div>
        )}
        {emptyDataset ? (
          <div className={styles.fill}>
            <EmptyState
              icon="images"
              title={t.datasets.noImagesTitle}
              text={t.datasets.noImages}
              actions={
                <>
                  <Button
                    variant="primary"
                    disabled={isPicking}
                    onClick={() => pickAndImport(dataset.id)}
                  >
                    {t.datasets.importImages}
                  </Button>
                  <Button disabled={isReading} onClick={pickYolo}>
                    {t.datasets.yolo.open}
                  </Button>
                  <Button onClick={onImportVideo}>{t.video.open}</Button>
                </>
              }
            />
          </div>
        ) : !isLoading && shown.length === 0 ? (
          <div className={styles.fill}>
            <EmptyState
              icon="search"
              title={
                filtering ? t.datasets.filter.noResults : t.datasets.noMatches
              }
              actions={
                filtering && (
                  <Button onClick={() => setFilter(NO_FILTER)}>
                    {t.datasets.filter.clear}
                  </Button>
                )
              }
            />
          </div>
        ) : isLoading ? (
          <div
            className={styles.grid}
            aria-busy="true"
            aria-label={t.datasets.loadingImages}
          >
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className={styles.thumb} aria-hidden="true">
                <div className={`${styles.pic} ${styles.skel}`} />
                <div className={styles.meta}>
                  <span className={styles.skelBar} />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div
            className={styles.grid}
            aria-label={t.datasets.imageCount(shown.length)}
          >
            {shown.map((img) => (
              <button
                key={img.id}
                type="button"
                className={styles.thumb}
                aria-pressed={selected.has(img.id)}
                aria-label={`${img.originalName}, ${badgeText(img)}`}
                onClick={() => toggle(img.id)}
                onDoubleClick={() => open(img.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  void showMenu(img);
                }}
              >
                <div className={styles.pic}>
                  <img
                    src={mediaUrl(session, img.id, { thumb: true, windows })}
                    alt=""
                    loading="lazy"
                    width={img.width}
                    height={img.height}
                  />
                </div>
                <div className={styles.meta}>
                  <span className={styles.name} title={img.originalName}>
                    {img.originalName}
                  </span>
                  <span className={`${styles.badge} ${styles[img.labelState]}`}>
                    {img.labelState === "negative" && (
                      <Icon name="circle" size="sm" />
                    )}
                    {badgeText(img)}
                  </span>
                </div>
              </button>
            ))}
            <div className={styles.foot}>
              {t.datasets.filter.result(shown.length)}
            </div>
          </div>
        )}
        {overlay}
      </div>
      {yolo && (
        <YoloImport
          key={yolo.n}
          datasetId={dataset.id}
          session={session}
          classes={classes}
          preview={yolo.preview}
          onPickAnother={pickYolo}
          onClose={() => setYolo(null)}
        />
      )}
    </>
  );

  function badgeText(img: ImageItem) {
    return img.labelState === "labeled"
      ? t.datasets.labelCount(img.shapeCount)
      : t.datasets.filter[img.labelState];
  }
}
