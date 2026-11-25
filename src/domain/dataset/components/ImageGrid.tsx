import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ModelRef, Scope } from "@/domain/autolabel/apis/autolabel.dto";
import {
  AutolabelBanner,
  useAutolabelEnd,
} from "@/domain/autolabel/components/AutolabelRun";
import AutolabelSheet from "@/domain/autolabel/components/AutolabelSheet";
import type { useAutolabel } from "@/domain/autolabel/queries/autolabel";
import { useComponents } from "@/domain/components/queries/components";
import { useModels } from "@/domain/training/queries/run";
import { useTrainingSets } from "@/domain/training/queries/training";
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
import {
  useClasses,
  useSetNegative,
  useSetReviewed,
} from "@/domain/labeling/queries/labeling";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { EmptyState, Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import {
  type ImageFilter,
  NO_FILTER,
  SORT_KEYS,
  type SortKey,
  type StateFilter,
  applyFilter,
  countStates,
  pickState,
  reviewState,
  sortImages,
  stateDisabled,
  toggleClass,
} from "@/utils/imageFilter";
import {
  NO_SELECTION,
  type Rect,
  type Selection,
  all,
  click,
  marquee,
  overlaps,
  within,
} from "@/utils/selection";
import { mediaUrl } from "@/utils/media";

import { Menu } from "@tauri-apps/api/menu";

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
const STATES: StateFilter[] = ["all", "none", "unreviewed", "reviewed"];
/** A press that moves less than this is a click, not a drag box. */
const DRAG_PX = 4;

/** Result of a bulk review change, shown above the grid. */
interface ReviewNotice {
  reviewed: boolean;
  changed: number;
  unlabeled: number;
}

/** m:ss of a video frame. */
function clock(ms: number) {
  const s = Math.floor(ms / 1000);

  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export default function ImageGrid({
  session,
  dataset,
  overlay,
  autolabel,
  busy,
  onImportVideo,
  firstRun = false,
  startYolo = false,
  askAutolabel,
  onAsked,
}: Readonly<{
  session: string;
  dataset: Dataset;
  /** The autolabel run lives above the tabs so it outlives this list. */
  autolabel: ReturnType<typeof useAutolabel>;
  /** Another job holds the runner (one job at a time). */
  busy: boolean;
  /** Starts S04 for this dataset; the flow lives above the grid. */
  onImportVideo: () => void;
  /** An import's end band asked to auto-label this dataset's unlabeled images. */
  /** A project made a moment ago: the empty screen is the first-data step (UI-03). */
  firstRun?: boolean;
  /** Start from YOLO Folder: open the labeled-data import once (ADR-012 decision 5). */
  startYolo?: boolean;
  askAutolabel: boolean;
  onAsked: () => void;
  /** Drop highlight (H03), laid over the list area below the list tools. */
  overlay?: ReactNode;
}>) {
  // hooks
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ImageFilter>(NO_FILTER);
  const [sort, setSort] = useState<SortKey>("imported");
  const [sel, setSel] = useState<Selection>(NO_SELECTION);
  const [refused, setRefused] = useState(0);
  const [reviewNotice, setReviewNotice] = useState<ReviewNotice | null>(null);
  /** Drag box in grid content coordinates, while dragging. */
  const [box, setBox] = useState<Rect | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  // `n` remounts the sheet when another folder is picked.
  const [yolo, setYolo] = useState<{ n: number; preview: YoloPreview } | null>(
    null,
  );
  const searchRef = useRef<HTMLInputElement>(null);
  /** Open autolabel sheet: its first scope, the images picked for "Selected" and the model
   * it starts with (default `firstModel`; V5's model menu passes one). */
  const [labelSheet, setLabelSheet] = useState<{
    scope: Scope;
    ids: string[];
    model?: ModelRef;
  } | null>(null);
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
  const { setReviewed, isSettingReviewed } = useSetReviewed(session);
  const { pickYoloFolder, isReading } = usePickYoloFolder();
  const models = useModels(session);
  const { components } = useComponents();
  const { sets: datasetSets } = useTrainingSets(session, dataset.id);

  const pickYolo = () =>
    pickYoloFolder(dataset.id, {
      onSuccess: (p) =>
        p && setYolo((y) => ({ n: (y?.n ?? 0) + 1, preview: p })),
    });

  const askedYolo = useRef(false);
  useEffect(() => {
    if (startYolo && !askedYolo.current) {
      askedYolo.current = true;
      pickYolo();
    }
    // Once per mount; pickYolo is a new function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startYolo]);

  const shown = sortImages(applyFilter(images, filter), sort);
  const order = shown.map((i) => i.id);
  const selectedIds = new Set(within(sel, order));
  const visibleSelected = shown.filter((i) => selectedIds.has(i.id));
  const counts = countStates(images);
  const shownCounts = countStates(visibleSelected);

  /** A new filter starts with nothing selected (prototype #images). */
  const changeFilter = (f: ImageFilter) => {
    setFilter(f);
    setSel(NO_SELECTION);
  };
  const open = (id: string) => setOpened({ id, ids: order });
  /** "Start review": the unreviewed images, in list order, from the first. */
  const startReview = () => {
    const f = { ...NO_FILTER, state: "unreviewed" as const };
    const ids = sortImages(applyFilter(images, f), sort).map((i) => i.id);
    changeFilter(f);
    if (ids.length > 0) {
      setOpened({ id: ids[0], ids });
    }
  };

  const run = autolabel.live?.datasetId === dataset.id ? autolabel.live : null;
  // The toast button outlives this render: it must see the images as they are when pressed.
  const review = useRef(startReview);
  useEffect(() => {
    review.current = startReview;
  });
  useAutolabelEnd(run, () => {
    autolabel.clear();
    review.current();
  });
  const installedWeights = components.filter(
    (c) => c.kind === "weight" && c.installed === "yes",
  );
  /** Prototype default: the newest model trained on this dataset, else the first weight. */
  const firstModel = ((): ModelRef | null => {
    const mine = new Set(datasetSets.map((i) => i.set.id));
    const trained = models
      .filter((m) => m.kind === "best" && m.setId && mine.has(m.setId))
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    if (trained) return { kind: "model", id: trained.id };
    const w = installedWeights[0];
    return w ? { kind: "pretrained", file: `${w.name}.pt` } : null;
  })();
  const openAutolabel = (scope: Scope, ids: string[], model?: ModelRef) => {
    autolabel.reset();
    setLabelSheet({ scope, ids, model });
  };
  // An end band's "Auto-label Unlabeled" opens the sheet like the toolbar does.
  const sheet =
    labelSheet ??
    (askAutolabel
      ? { scope: "unlabeled" as const, ids: [], model: undefined }
      : null);
  const closeSheet = () => {
    setLabelSheet(null);
    onAsked();
  };

  // A finished run shows its unreviewed images (prototype #autorun).
  // Adjusted while rendering (once per run), not in an effect.
  const [filteredRun, setFilteredRun] = useState<string | null>(null);
  if (run?.end && run.tally.written > 0 && filteredRun !== run.id) {
    setFilteredRun(run.id);
    setFilter({ ...NO_FILTER, state: "unreviewed" });
    setSel(NO_SELECTION);
  }

  const markReviewed = (targets: ImageItem[], reviewed: boolean) => {
    if (targets.length === 0) {
      return;
    }
    setReviewed(
      { datasetId: dataset.id, imageIds: targets.map((i) => i.id), reviewed },
      { onSuccess: (r) => setReviewNotice({ reviewed, ...r }) },
    );
  };

  /** Starts a drag box on empty grid space; a press without a drag clears the selection. */
  const startBox = (e: React.PointerEvent<HTMLDivElement>) => {
    const grid = gridRef.current;
    if (e.button !== 0 || e.target !== grid || !grid) {
      return;
    }
    const add = e.metaKey || e.ctrlKey || e.shiftKey;
    const base = sel;
    const r = grid.getBoundingClientRect();
    const at = (ev: PointerEvent) => ({
      x: ev.clientX - r.left + grid.scrollLeft,
      y: ev.clientY - r.top + grid.scrollTop,
    });
    const from = at(e.nativeEvent);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const to = at(ev);
      if (!moved && Math.hypot(to.x - from.x, to.y - from.y) < DRAG_PX) {
        return;
      }
      moved = true;
      const rect = {
        left: Math.min(from.x, to.x),
        top: Math.min(from.y, to.y),
        right: Math.max(from.x, to.x),
        bottom: Math.max(from.y, to.y),
      };
      setBox(rect);
      const hit: string[] = [];
      for (const el of grid.querySelectorAll<HTMLElement>("[data-id]")) {
        const b = el.getBoundingClientRect();
        const cell = {
          left: b.left - r.left + grid.scrollLeft,
          top: b.top - r.top + grid.scrollTop,
          right: b.right - r.left + grid.scrollLeft,
          bottom: b.bottom - r.top + grid.scrollTop,
        };
        if (overlaps(rect, cell)) {
          hit.push(el.dataset.id ?? "");
        }
      }
      setSel(marquee(base, hit, add));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setBox(null);
      if (!moved && !add) {
        setSel(NO_SELECTION);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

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
    const targets = selectedIds.has(img.id) ? visibleSelected : [img];
    const allNegative = targets.every((i) => i.labelState === "negative");
    const states = new Set(targets.map(reviewState));
    const menu = await Menu.new({
      items: [
        { id: "open", text: t.datasets.openImage, action: () => open(img.id) },
        {
          id: "autolabel",
          text: t.autolabel.openMenu,
          enabled: !autolabel.running,
          action: () =>
            openAutolabel(
              "selected",
              targets.map((i) => i.id),
            ),
        },
        {
          id: "reviewed",
          text: t.datasets.review.markReviewed,
          enabled: states.has("unreviewed"),
          action: () => markReviewed(targets, true),
        },
        {
          id: "unreviewed",
          text: t.datasets.review.markUnreviewed,
          enabled: states.has("reviewed"),
          action: () => markReviewed(targets, false),
        },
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
      if (typingIn(e.target)) {
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "a"
      ) {
        e.preventDefault();
        setSel(all(order));
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.shiftKey && e.key.toLowerCase() === "n") {
        markNegative(visibleSelected);
      } else if (e.key === "Enter" && visibleSelected.length > 0) {
        open(visibleSelected[0].id);
      } else if (e.key === "Escape" && visibleSelected.length > 0) {
        setSel(NO_SELECTION);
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

  const filtering = filter.state !== "all" || filter.classIds.length > 0;

  const classMenu = async () => {
    const menu = await Menu.new({
      items:
        classes.length === 0
          ? [{ id: "none", text: t.datasets.filter.allClasses, enabled: false }]
          : classes.map((c) => ({
              id: c.id,
              text: `${c.name}  ${c.imageCount}`,
              checked: filter.classIds.includes(c.id),
              action: () => changeFilter(toggleClass(filter, c.id)),
            })),
    });
    await menu.popup();
  };

  const sortMenu = async () => {
    const menu = await Menu.new({
      items: SORT_KEYS.map((k) => ({
        id: k,
        text: t.datasets.sort[k],
        checked: sort === k,
        action: () => setSort(k),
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
            onChange={(s) => changeFilter(pickState(filter, s))}
            options={STATES.map((s) => ({
              value: s,
              label: `${t.datasets.filter[s]} ${counts[s].toLocaleString()}`,
              disabled: stateDisabled(filter, s),
              title:
                s === "unreviewed"
                  ? t.datasets.filter.unreviewedHint
                  : s === "reviewed"
                    ? t.datasets.filter.reviewedHint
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
          <Button
            icon="sliders"
            aria-haspopup="menu"
            aria-label={`${t.datasets.sort.label}: ${t.datasets.sort[sort]}`}
            className={sort !== "imported" ? styles.on : undefined}
            onClick={() => void sortMenu()}
          >
            {t.datasets.sort[sort]}
            <Icon name="chevron-down" size="sm" />
          </Button>
          {filtering && (
            <IconButton
              icon="close"
              label={t.datasets.filter.clear}
              onClick={() => changeFilter(NO_FILTER)}
            />
          )}
          <div className={styles.spacer} />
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
            icon="sparkles"
            disabled={autolabel.running}
            onClick={() =>
              openAutolabel(
                visibleSelected.length > 0
                  ? "selected"
                  : counts.none > 0
                    ? "unlabeled"
                    : "all",
                visibleSelected.map((i) => i.id),
              )
            }
          >
            {t.autolabel.open}
          </Button>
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
      {!emptyDataset && (
        <div
          className={`${styles.selBar} ${visibleSelected.length === 0 ? styles.quiet : ""}`}
          role="toolbar"
          aria-label={t.datasets.select.count(visibleSelected.length)}
        >
          {visibleSelected.length === 0 ? (
            <>
              <span>
                {t.datasets.select.shown(shown.length)}
                {filtering &&
                  ` · ${t.datasets.select.filtered(images.length - shown.length)}`}
              </span>
              <Button
                variant="plain"
                disabled={shown.length === 0}
                onClick={() => setSel(all(order))}
              >
                {t.datasets.select.selectAll} <kbd>⌘A</kbd>
              </Button>
              <span className={styles.spacer} />
              <span className={styles.selHint}>{t.datasets.select.hint}</span>
            </>
          ) : (
            <>
              <b>{t.datasets.select.count(visibleSelected.length)}</b>
              {visibleSelected.length < shown.length && (
                <Button variant="plain" onClick={() => setSel(all(order))}>
                  {t.datasets.select.allFiltered(shown.length)}
                </Button>
              )}
              <Button
                icon="sparkles"
                disabled={autolabel.running}
                onClick={() =>
                  openAutolabel(
                    "selected",
                    visibleSelected.map((i) => i.id),
                  )
                }
              >
                {t.autolabel.openSelected}
              </Button>
              <Button
                icon="check"
                disabled={isSettingReviewed || shownCounts.unreviewed === 0}
                onClick={() => markReviewed(visibleSelected, true)}
              >
                {t.datasets.review.markReviewed}
              </Button>
              <Button
                disabled={isSettingReviewed || shownCounts.reviewed === 0}
                onClick={() => markReviewed(visibleSelected, false)}
              >
                {t.datasets.review.markUnreviewed}
              </Button>
              <Button
                disabled={isHiding}
                onClick={() =>
                  hide(
                    {
                      datasetId: dataset.id,
                      imageIds: visibleSelected.map((i) => i.id),
                    },
                    { onSuccess: () => setSel(NO_SELECTION) },
                  )
                }
              >
                {t.datasets.hideSelected(visibleSelected.length)}
              </Button>
              <span className={styles.spacer} />
              <Button variant="plain" onClick={() => setSel(NO_SELECTION)}>
                {t.datasets.select.clear}
              </Button>
            </>
          )}
        </div>
      )}
      <div className={styles.body}>
        <div className={styles.listArea}>
          {run && !run.end && (
            <AutolabelBanner live={run} onStop={() => void autolabel.stop()} />
          )}
          {reviewNotice && (
            <div className={styles.notice}>
              <Note>
                {reviewNotice.reviewed
                  ? t.datasets.review.markedReviewed(reviewNotice.changed)
                  : t.datasets.review.markedUnreviewed(reviewNotice.changed)}
                {reviewNotice.unlabeled > 0 &&
                  ` ${t.datasets.review.skippedUnlabeled(reviewNotice.unlabeled)}`}{" "}
                <Button variant="plain" onClick={() => setReviewNotice(null)}>
                  {t.errors.dismiss}
                </Button>
              </Note>
            </div>
          )}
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
                icon="image"
                title={firstRun ? t.project.firstTitle : t.project.emptyTitle}
                text={firstRun ? t.project.firstBody : t.project.emptyBody}
                actions={
                  <>
                    <Button
                      variant="primary"
                      icon="film"
                      onClick={onImportVideo}
                    >
                      {t.project.importVideo}
                    </Button>
                    <Button
                      icon="images"
                      busy={isPicking}
                      onClick={() => pickAndImport(dataset.id)}
                    >
                      {t.project.importImages}
                    </Button>
                    <Button
                      icon="database-plus"
                      busy={isReading}
                      onClick={pickYolo}
                    >
                      {t.project.importLabeled}
                    </Button>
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
                text={
                  filter.state === "unreviewed" && filter.classIds.length === 0
                    ? t.datasets.noUnreviewed
                    : undefined
                }
                actions={
                  filtering && (
                    <Button onClick={() => changeFilter(NO_FILTER)}>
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
              ref={gridRef}
              className={styles.grid}
              aria-label={t.datasets.imageCount(shown.length)}
              onPointerDown={startBox}
            >
              {shown.map((img) => (
                <button
                  key={img.id}
                  data-id={img.id}
                  type="button"
                  className={styles.thumb}
                  aria-pressed={selectedIds.has(img.id)}
                  aria-label={`${img.originalName}, ${badgeText(img)}${reviewText(img) ? `, ${reviewText(img)}` : ""}`}
                  onClick={(e) =>
                    setSel(
                      click(sel, order, img.id, {
                        toggle: e.metaKey || e.ctrlKey,
                        shift: e.shiftKey,
                      }),
                    )
                  }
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
                    {reviewState(img) !== "none" && (
                      <span
                        className={`${styles.pill} ${img.reviewed ? styles.ok : styles.warnPill}`}
                      >
                        {img.reviewed && <Icon name="check" size="sm" />}
                        {reviewText(img)}
                      </span>
                    )}
                  </div>
                  <div className={styles.meta}>
                    <span className={styles.nameRow}>
                      <span className={styles.srcDot} title={sourceText(img)} />
                      <span className={styles.name} title={img.originalName}>
                        {img.originalName}
                      </span>
                    </span>
                    <span
                      className={`${styles.badge} ${styles[img.labelState]}`}
                    >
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
              {box && (
                <div
                  className={styles.marquee}
                  style={{
                    left: box.left,
                    top: box.top,
                    width: box.right - box.left,
                    height: box.bottom - box.top,
                  }}
                />
              )}
            </div>
          )}
          {overlay}
        </div>
        {!emptyDataset && (
          <aside className={styles.info} aria-label={t.datasets.info.review}>
            {infoPanel()}
          </aside>
        )}
      </div>
      {sheet && (
        <AutolabelSheet
          session={session}
          datasetId={dataset.id}
          scope={sheet.scope}
          selectedIds={sheet.ids}
          unlabeledCount={counts.none}
          allCount={images.length}
          models={models}
          weights={installedWeights}
          classes={classes}
          firstModel={sheet.model ?? firstModel}
          busy={busy || autolabel.running}
          pending={autolabel.isPending}
          error={autolabel.error}
          onStart={(n, label) =>
            void autolabel.start(n, label).then(
              closeSheet,
              // Shown in the sheet from the mutation's error.
              () => {},
            )
          }
          onClose={closeSheet}
        />
      )}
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

  function reviewText(img: ImageItem) {
    const st = reviewState(img);

    return st === "none" ? "" : t.datasets.review[st];
  }

  function sourceText(img: ImageItem) {
    const src = t.datasets.source;
    if (img.source === "video" && img.sourceName) {
      return src.video(
        img.sourceName,
        clock(img.timeMs ?? 0),
        img.frameNo ?? 0,
      );
    }
    if (img.sourceName) {
      return src.yolo(baseName(img.sourceName));
    }

    return src.files;
  }

  function infoPanel() {
    const info = t.datasets.info;
    if (visibleSelected.length === 1) {
      const img = visibleSelected[0];
      const st = reviewState(img);
      const rows: [string, string][] = [
        [info.size, `${img.width} × ${img.height}`],
        [info.boxes, badgeText(img)],
        [
          info.review,
          st === "none"
            ? "—"
            : st === "reviewed"
              ? t.datasets.review.reviewed
              : img.human
                ? info.unreviewedHuman
                : info.unreviewedAuto,
        ],
        [t.datasets.source.label, sourceText(img)],
      ];

      return (
        <>
          <h3 className={styles.infoTitle} title={img.originalName}>
            {img.originalName}
          </h3>
          <dl className={styles.infoRows}>
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </>
      );
    }
    const many = visibleSelected.length > 1;
    const c = many ? shownCounts : counts;
    const boxes = (many ? visibleSelected : images).reduce(
      (n, i) => n + i.shapeCount,
      0,
    );

    return (
      <>
        <h3 className={styles.infoTitle}>
          {many ? info.selected(visibleSelected.length) : info.thisDataset}
        </h3>
        <dl className={styles.infoRows}>
          {(["none", "unreviewed", "reviewed"] as const).map((k) => (
            <div key={k}>
              <dt>{t.datasets.filter[k]}</dt>
              <dd>{c[k].toLocaleString()}</dd>
            </div>
          ))}
          <div>
            <dt>{info.boxes}</dt>
            <dd>{boxes.toLocaleString()}</dd>
          </div>
        </dl>
        {many ? (
          <p className={styles.muted}>{info.selectHint}</p>
        ) : (
          counts.unreviewed > 0 && (
            <div className={styles.reviewCard}>
              <b>{info.unreviewedCard(counts.unreviewed)}</b>
              <p className={styles.muted}>{info.unreviewedCardText}</p>
              <Button variant="primary" onClick={startReview}>
                {info.startReview}
              </Button>
            </div>
          )
        )}
      </>
    );
  }

  function badgeText(img: ImageItem) {
    return img.labelState === "labeled"
      ? t.datasets.labelCount(img.shapeCount)
      : t.datasets.filter[img.labelState];
  }
}
