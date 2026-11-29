import {
  type ReactNode,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ModelRef, Scope } from "@/domain/autolabel/apis/autolabel.dto";
import AutolabelSheet from "@/domain/autolabel/components/AutolabelSheet";
import type { useAutolabel } from "@/domain/autolabel/queries/autolabel";
import { useComponents } from "@/domain/components/queries/components";
import { useModels } from "@/domain/training/queries/run";
import { useTrainingSets } from "@/domain/training/queries/training";
import type { Dataset, ImageItem } from "@/domain/dataset/apis/dataset.dto";
import DeleteImagesDialog from "@/domain/dataset/components/DeleteImagesDialog";
import ExportSheet from "@/domain/dataset/components/ExportSheet";
import styles from "@/domain/dataset/components/Images.module.css";
import { useImages } from "@/domain/dataset/queries/dataset";
import { useFlag } from "@/domain/settings/queries/settings";
import LabelingScreen, {
  typingIn,
} from "@/domain/labeling/components/LabelingScreen";
import {
  useClasses,
  useSetNegative,
  useSetReviewed,
} from "@/domain/labeling/queries/labeling";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { Badge, Chip } from "@/shared/components/ui/Chip";
import { EmptyState } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import {
  type ImageFilter,
  NO_FILTER,
  SORT_KEYS,
  STATES,
  type SortKey,
  type StateFilter,
  applyFilter,
  chipCounts,
  imageState,
  pickState,
  sourceKey,
  sortImages,
  sources,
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
  within,
} from "@/utils/selection";
import { mediaUrl } from "@/utils/media";
import { type RowRange, cellsIn } from "@/utils/virtualGrid";
import { measureGrid, useVirtualGrid } from "@/shared/hooks/useVirtualGrid";

import { Menu } from "@tauri-apps/api/menu";

/** Scroll pause after which newly drawn cells ask for their thumbnails. */
const SETTLE_MS = 100;

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");
/** A press that moves less than this is a click, not a drag box. */
const DRAG_PX = 4;

/** m:ss of a video frame. */
function clock(ms: number) {
  const s = Math.floor(ms / 1000);

  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function baseName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** A filter asked from outside the list (an import's Show Images, an end toast); `n` repeats it. */
export interface ListAsk {
  state: StateFilter;
  /** Only these images (an import's Show Changed). */
  ids?: string[];
  /** Open the first one too (autolabel's Review Images). */
  review?: boolean;
  n: number;
}

export default function ImageGrid({
  session,
  dataset,
  overlay,
  autolabel,
  busy,
  training,
  engineReady,
  engineInstalling,
  engineDone,
  engineSize,
  onGetEngine,
  onViewComponents,
  onImportVideo,
  onImportImages,
  onImportLabeled,
  readingLabeled,
  onNewSet,
  listAsk,
  exportAsk,
  onExportAsked,
  firstRun = false,
  askAutolabel,
  askModel,
  onAsked,
}: Readonly<{
  session: string;
  dataset: Dataset;
  /** The autolabel run lives above the tabs so it outlives this list. */
  autolabel: ReturnType<typeof useAutolabel>;
  /** Another job holds the runner (one job at a time). */
  busy: boolean;
  /** A training run is going (UI-16 waits for it). */
  training: boolean;
  engineReady: boolean;
  /** The engine's download size, "" when unknown. */
  engineSize: string;
  /** UI-16 Get Now: install the engine, then start this run. */
  engineInstalling: boolean;
  engineDone: string;
  /** Installs the engine; the open sheet's Start lights up once it is in. */
  onGetEngine: () => void;
  onViewComponents: () => void;
  /** Starts the video import for this dataset; the flow lives above the grid. */
  onImportVideo: () => void;
  /** Opens the Import Images sheet (UI-11), which lives above the grid like a drop. */
  onImportImages: () => void;
  /** Picks a YOLO folder; its sheet lives above the grid so the menu and Classes reach it. */
  /** `zip`: pick a .zip instead of a folder (F11). */
  onImportLabeled: (zip?: boolean) => void;
  readingLabeled: boolean;
  /** UI-24 New Training Set…. */
  onNewSet: () => void;
  listAsk: ListAsk | null;
  /** File › Export… was chosen: the sheet is open until `onExportAsked` clears it. */
  exportAsk: boolean;
  onExportAsked: () => void;
  /** A project made a moment ago: the empty screen is the first-data step (UI-03). */
  firstRun?: boolean;
  /** An end band asked to auto-label this dataset's unlabeled images. */
  askAutolabel: boolean;
  /** The model Auto-label with This picked (UI-42). */
  askModel?: ModelRef;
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
  /** Images whose thumbnail didn't load: the original is gone (F9). shortcut: a thumbnail made
   * before the original went missing still shows; ask Rust for the file if people need it. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const markMissing = (id: string) =>
    setMissing((m) => (m.has(id) ? m : new Set(m).add(id)));
  /** Drag box in grid content coordinates, while dragging. */
  const [box, setBox] = useState<Rect | null>(null);
  /** While scrolling: the rows drawn when it started. Rows scrolled in since then wait for their
   * thumbnail until scrolling pauses, so a fast scroll doesn't queue every thumbnail it passes. */
  const [moving, setMoving] = useState<RowRange | null>(null);
  const settle = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(settle.current), []);
  const searchRef = useRef<HTMLInputElement>(null);
  /** Open Export sheet, with the images picked when it opened. */
  const [exporting, setExporting] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState<ImageItem[] | null>(null);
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
  // D3-18: only the person opens or closes the inspector (⌥⌘I, its close button), kept across launches.
  const panel = useFlag("inspectorImages");
  const { images, isLoading } = useImages(
    session,
    dataset.id,
    useDeferredValue(search),
  );
  const { classes } = useClasses(session, dataset.id);
  const { setNegative } = useSetNegative(session);
  const { setReviewed, isSettingReviewed } = useSetReviewed(session);
  const models = useModels(session);
  const { components } = useComponents();
  const { sets: datasetSets } = useTrainingSets(session, dataset.id);
  const im = t.images;

  const shown = sortImages(applyFilter(images, filter), sort);
  const order = shown.map((i) => i.id);
  const selectedIds = new Set(within(sel, order));
  const visibleSelected = shown.filter((i) => selectedIds.has(i.id));

  /** Virtual grid (H4): only rows near the view are drawn. */
  const {
    ref: setGrid,
    grid,
    metrics,
    from: drawFrom,
    to: drawTo,
    pad,
  } = useVirtualGrid(shown.length, (drawn) => {
    if (!moving) setMoving(drawn);
    clearTimeout(settle.current);
    settle.current = window.setTimeout(() => setMoving(null), SETTLE_MS);
  });
  /** Cell `i` scrolled in during the current scroll: no thumbnail request yet. */
  const waits = (i: number) =>
    !!moving &&
    !!metrics &&
    (i < moving.first * metrics.cols || i >= moving.last * metrics.cols);

  const counts = chipCounts(images, filter);
  const nrOnly = filter.state === "nr";

  /** A new filter starts with nothing selected (prototype `setFlt`). */
  const changeFilter = (f: ImageFilter) => {
    setFilter(f);
    setSel(NO_SELECTION);
  };
  // Show Images and the like, asked from outside (adjusted while rendering, once per ask).
  const [askedList, setAskedList] = useState(0);
  if (listAsk && listAsk.n !== askedList) {
    setAskedList(listAsk.n);
    changeFilter({
      ...NO_FILTER,
      state: listAsk.state,
      ids: listAsk.ids ?? null,
    });
    const ids = listAsk.review
      ? sortImages(
          applyFilter(images, { ...NO_FILTER, state: listAsk.state }),
          sort,
        ).map((i) => i.id)
      : [];
    setOpened(ids.length > 0 ? { id: ids[0], ids } : null);
  }
  const open = (id: string) => setOpened({ id, ids: order });
  /** UI-20 Review from First: the picked Not Reviewed image, else the first; n/N stay in the list. */
  const reviewFirst = () => {
    const f = { ...filter, state: "nr" as const };
    const ids = sortImages(applyFilter(images, f), sort).map((i) => i.id);
    if (ids.length === 0) return;
    const one = visibleSelected.length === 1 ? visibleSelected[0].id : null;
    changeFilter(f);
    setOpened({ id: one && ids.includes(one) ? one : ids[0], ids });
  };

  const run = autolabel.live?.datasetId === dataset.id ? autolabel.live : null;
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
  const notReviewed = images.filter((i) => !i.reviewed).length;
  // An end band's "Auto-label Unlabeled" opens the sheet like the toolbar does.
  const sheet =
    labelSheet ??
    (askAutolabel
      ? { scope: "notReviewed" as const, ids: [], model: askModel }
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
    setFilter({ ...NO_FILTER, state: "nr" });
    setSel(NO_SELECTION);
  }

  /** Reviewed: an image without labels becomes Empty (a negative revision, ADR-012 decision 8);
   * the rest only flip `reviewed`. Not Reviewed flips `reviewed` back. */
  const markReviewed = (targets: ImageItem[], reviewed: boolean) => {
    const ids = (pick: (i: ImageItem) => boolean) =>
      targets.filter(pick).map((i) => i.id);
    const flip = ids((i) =>
      reviewed ? !i.reviewed && i.labelState !== "none" : i.reviewed,
    );
    const empty = reviewed ? ids((i) => i.labelState === "none") : [];
    const done = () => setSel(NO_SELECTION);
    if (flip.length > 0) {
      setReviewed(
        { datasetId: dataset.id, imageIds: flip, reviewed },
        { onSuccess: done },
      );
    }
    if (empty.length > 0) {
      setNegative(
        { datasetId: dataset.id, imageIds: empty, negative: true },
        { onSuccess: done },
      );
    }
  };

  /** Starts a drag box on empty grid space; a press without a drag clears the selection. */
  const startBox = (e: React.PointerEvent<HTMLDivElement>) => {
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
      // By position, so cells under the box that are not drawn count too. Measured now: the
      // inspector opening or closing as the selection changes reflows the columns mid-drag.
      const m = measureGrid(grid);
      const hit = m ? cellsIn(m, order.length, rect).map((i) => order[i]) : [];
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

  /** UI-09 context menu; a right-click outside the selection picks that image first. */
  const showMenu = async (img: ImageItem) => {
    const inSel = selectedIds.has(img.id);
    if (!inSel)
      setSel(
        click(NO_SELECTION, order, img.id, { toggle: false, shift: false }),
      );
    const targets = inSel ? visibleSelected : [img];
    const menu = await Menu.new({
      items: [
        {
          id: "open",
          text: im.open,
          accelerator: "Enter",
          action: () => open(img.id),
        },
        {
          id: "reviewed",
          text: im.markReviewed,
          enabled: targets.some((i) => !i.reviewed),
          action: () => markReviewed(targets, true),
        },
        {
          id: "unreviewed",
          text: im.markNotReviewed,
          enabled: targets.some((i) => i.reviewed),
          action: () => markReviewed(targets, false),
        },
        { item: "Separator" as const },
        {
          id: "autolabel",
          text: im.autolabelSelected,
          enabled: !autolabel.running,
          action: () =>
            openAutolabel(
              "selected",
              targets.map((i) => i.id),
            ),
        },
        {
          id: "export",
          text: t.exporting.openSelected,
          action: () => setExporting(targets.map((i) => i.id)),
        },
        { item: "Separator" as const },
        { id: "delete", text: im.delete, action: () => setDeleting(targets) },
      ],
    });
    await menu.popup();
  };

  useMenuEvent(MENU.command, (c) => {
    if (c === "show_inspector" && !opened) panel.set(!panel.on);
  });

  // Keys act on the list while it is showing (UI-08 keyboard).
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
      if (document.querySelector("dialog[open]")) {
        return;
      }
      if (e.key === "Escape") {
        // Esc: the selection first, then the search.
        if (visibleSelected.length > 0) setSel(NO_SELECTION);
        else if (search) setSearch("");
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
      if (e.metaKey || e.ctrlKey || e.altKey || e.key !== "Enter") {
        return;
      }
      if (nrOnly) reviewFirst();
      else if (visibleSelected.length === 1) open(visibleSelected[0].id);
    };
    window.addEventListener("keydown", onKey);

    return () => window.removeEventListener("keydown", onKey);
  });

  if (opened) {
    const byId = new Map(images.map((i) => [i.id, i]));

    return (
      <>
        <LabelingScreen
          session={session}
          dataset={dataset}
          images={opened.ids.flatMap((id) => byId.get(id) ?? [])}
          imageId={opened.id}
          filterName={im.chips[filter.state]}
          onOpen={(id) => setOpened({ ...opened, id })}
          onClose={() => setOpened(null)}
        />
        {overlay}
      </>
    );
  }

  const filtering =
    filter.state !== "all" ||
    filter.classIds.length > 0 ||
    filter.source !== null ||
    filter.ids !== null;

  const sourceName = (key: string) => {
    if (key === "files") return im.sourceFiles;
    const [kind, ...name] = key.split(":");
    const path = name.join(":");
    return kind === "video" ? path : im.sourceYolo(baseName(path));
  };
  const sourceMenu = async () => {
    const menu = await Menu.new({
      items: [null, ...sources(images)].map((k) => ({
        id: k ?? "all",
        text: k === null ? im.all : sourceName(k),
        checked: filter.source === k,
        action: () => changeFilter({ ...filter, source: k }),
      })),
    });
    await menu.popup();
  };

  const classMenu = async () => {
    const menu = await Menu.new({
      items: [
        {
          id: "all",
          text: im.all,
          checked: filter.classIds.length === 0,
          action: () => changeFilter({ ...filter, classIds: [] }),
        },
        ...classes.map((c) => ({
          id: c.id,
          text: `${c.name}  ${c.imageCount}`,
          checked: filter.classIds.includes(c.id),
          action: () => changeFilter(toggleClass(filter, c.id)),
        })),
      ],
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
    const items = im.importItems;
    const menu = await Menu.new({
      items: [
        { id: "video", text: items.video[0], action: onImportVideo },
        { id: "images", text: items.images[0], action: onImportImages },
        // F11: a submenu, since one OS picker can't take a folder and a file.
        {
          id: "yolo",
          text: items.labeledMenu,
          enabled: !readingLabeled,
          items: [
            {
              id: "yolo-folder",
              text: items.labeledFolder,
              action: () => onImportLabeled(false),
            },
            {
              id: "yolo-zip",
              text: items.labeledZip,
              action: () => onImportLabeled(true),
            },
          ],
        },
      ],
    });
    await menu.popup();
  };

  const emptyDataset = !isLoading && images.length === 0 && !search;
  const many = visibleSelected.length > 1;
  const one = visibleSelected.length === 1 ? visibleSelected[0] : null;
  const className = new Map(classes.map((c) => [c.id, c.name]));
  const filterName =
    filter.state !== "all"
      ? im.chips[filter.state]
      : filter.classIds.length > 0
        ? filter.classIds.map((c) => className.get(c) ?? "").join(", ")
        : filter.source
          ? sourceName(filter.source)
          : filter.ids
            ? im.changedChip
            : "";

  return (
    <>
      <header className={styles.head}>
        <h2>
          {im.title}
          <span>{dataset.imageCount.toLocaleString()}</span>
        </h2>
        <span className={styles.grow} />
        <Button
          icon="sparkles"
          disabled={autolabel.running || images.length === 0}
          onClick={() =>
            openAutolabel(
              visibleSelected.length > 0
                ? "selected"
                : notReviewed > 0
                  ? "notReviewed"
                  : "all",
              visibleSelected.map((i) => i.id),
            )
          }
        >
          {t.autolabel.open}
        </Button>
        <Button
          icon="download"
          disabled={images.length === 0}
          onClick={() => setExporting(visibleSelected.map((i) => i.id))}
        >
          {t.exporting.open}
        </Button>
        <Button
          variant="primary"
          icon="plus"
          aria-haspopup="menu"
          onClick={() => void importMenu()}
        >
          {im.import}
          <Icon name="chevron-down" size="sm" />
        </Button>
      </header>
      {!emptyDataset && (
        <div className={styles.fbar} role="toolbar" aria-label={im.tools}>
          {STATES.map((st) => (
            <Chip
              key={st}
              pressed={filter.state === st}
              count={counts[st]}
              disabled={stateDisabled(filter, st)}
              title={im.chipHints[st] || undefined}
              onClick={() => changeFilter(pickState(filter, st))}
            >
              {im.chips[st]}
            </Chip>
          ))}
          {filter.ids && (
            <Chip
              pressed
              count={filter.ids.length}
              title={im.changedClear}
              onClick={() => changeFilter({ ...filter, ids: null })}
            >
              {im.changedChip}
            </Chip>
          )}
          <span className={styles.grow} />
          <button
            type="button"
            className={styles.sel}
            aria-haspopup="menu"
            aria-pressed={filter.source !== null}
            onClick={() => void sourceMenu()}
          >
            {im.source(filter.source ? sourceName(filter.source) : im.all)}
            <Icon name="chevron-down" size="sm" />
          </button>
          <button
            type="button"
            className={styles.sel}
            aria-haspopup="menu"
            aria-pressed={filter.classIds.length > 0}
            onClick={() => void classMenu()}
          >
            {im.klass(
              filter.classIds.length === 0
                ? im.all
                : filter.classIds.length === 1
                  ? (className.get(filter.classIds[0]) ?? "")
                  : im.classes(filter.classIds.length),
            )}
            <Icon name="chevron-down" size="sm" />
          </button>
          <button
            type="button"
            className={styles.sel}
            aria-haspopup="menu"
            onClick={() => void sortMenu()}
          >
            {im.sort(t.datasets.sort[sort])}
            <Icon name="chevron-down" size="sm" />
          </button>
          <label className={styles.search}>
            <Icon name="search" size="sm" />
            <input
              ref={searchRef}
              type="search"
              aria-label={im.search}
              placeholder={im.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>
      )}
      {!emptyDataset && nrOnly && counts.nr > 0 && (
        <div className={styles.banner} role="note">
          <Icon name="clipboard-check" size="sm" />
          <span className={styles.grow}>{im.nrBanner(counts.nr)}</span>
          <Button variant="primary" onClick={reviewFirst}>
            {im.reviewFirst} <kbd>↵</kbd>
          </Button>
        </div>
      )}
      <div className={styles.body}>
        <div className={styles.listArea}>
          {emptyDataset ? (
            <EmptyState
              icon="image"
              title={firstRun ? t.project.firstTitle : t.project.emptyTitle}
              text={firstRun ? t.project.firstBody : t.project.emptyBody}
              actions={
                <>
                  <Button variant="primary" icon="film" onClick={onImportVideo}>
                    {t.project.importVideo}
                  </Button>
                  <Button icon="images" onClick={onImportImages}>
                    {t.project.importImages}
                  </Button>
                  <Button
                    icon="database-plus"
                    busy={readingLabeled}
                    onClick={() => onImportLabeled()}
                  >
                    {t.project.importLabeled}
                  </Button>
                </>
              }
            />
          ) : !isLoading && shown.length === 0 && nrOnly && !search ? (
            <EmptyState
              icon="check-circle"
              title={im.allReviewedTitle}
              text={im.allReviewedText}
              actions={
                <>
                  <Button
                    variant="primary"
                    icon="list-checks"
                    onClick={onNewSet}
                  >
                    {im.newSet}
                  </Button>
                  <Button onClick={() => changeFilter(NO_FILTER)}>
                    {im.showAll}
                  </Button>
                </>
              }
            />
          ) : !isLoading && shown.length === 0 ? (
            <EmptyState
              icon={filtering ? "filter" : "search"}
              title={
                filtering ? im.noneTitle(filterName) : t.datasets.noMatches
              }
              text={filtering ? im.noneText : undefined}
              actions={
                filtering && (
                  <Button onClick={() => changeFilter(NO_FILTER)}>
                    {im.clearFilters}
                  </Button>
                )
              }
            />
          ) : isLoading ? (
            <div
              className={styles.grid}
              aria-busy="true"
              aria-label={t.datasets.loadingImages}
            >
              {Array.from({ length: 12 }, (_, i) => (
                <div key={i} className={styles.thumb} aria-hidden="true">
                  <span className={`${styles.pic} ${styles.skel}`} />
                  <div className={styles.cap} />
                </div>
              ))}
            </div>
          ) : (
            <div
              ref={setGrid}
              className={styles.grid}
              aria-label={t.datasets.imageCount(shown.length)}
              onPointerDown={startBox}
            >
              {pad.before > 0 && (
                <div className={styles.spacer} style={{ height: pad.before }} />
              )}
              {shown.slice(drawFrom, drawTo).map((img, k) => {
                const nr = imageState(img) === "nr";
                return (
                  <button
                    key={img.id}
                    data-id={img.id}
                    type="button"
                    className={`${styles.thumb} ${nr ? styles.nr : ""}`}
                    aria-pressed={selectedIds.has(img.id)}
                    aria-label={`${img.originalName}, ${stateText(img)}`}
                    onClick={(e) =>
                      setSel(
                        click(sel, order, img.id, {
                          toggle: e.metaKey || e.ctrlKey,
                          shift: e.shiftKey,
                        }),
                      )
                    }
                    onDoubleClick={() =>
                      nrOnly
                        ? setOpened({ id: img.id, ids: order })
                        : open(img.id)
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      void showMenu(img);
                    }}
                  >
                    {missing.has(img.id) ? (
                      <span className={`${styles.pic} ${styles.noOriginal}`}>
                        <Icon name="image-off" />
                        {im.noOriginal}
                      </span>
                    ) : waits(drawFrom + k) ? (
                      <span className={styles.pic} />
                    ) : (
                      <img
                        className={styles.pic}
                        src={mediaUrl(session, img.id, {
                          thumb: true,
                          windows,
                        })}
                        alt=""
                        loading="lazy"
                        width={img.width}
                        height={img.height}
                        onError={() => markMissing(img.id)}
                      />
                    )}
                    <span className={styles.cap}>
                      <span className={styles.name} title={img.originalName}>
                        {img.originalName}
                      </span>
                      {nr && !nrOnly ? (
                        <Badge tone="warn">{im.chips.nr}</Badge>
                      ) : (
                        <span className={styles.muted}>{stateText(img)}</span>
                      )}
                    </span>
                  </button>
                );
              })}
              {pad.after > 0 && (
                <div className={styles.spacer} style={{ height: pad.after }} />
              )}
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
          {many && (
            <div
              className={styles.selfloat}
              role="toolbar"
              aria-label={im.selected(visibleSelected.length)}
            >
              <b>{im.selected(visibleSelected.length)}</b>
              {visibleSelected.length < shown.length && (
                <button
                  type="button"
                  className={styles.link}
                  onClick={() => setSel(all(order))}
                >
                  {im.selectAllFiltered(shown.length)}
                </button>
              )}
              <span className={styles.vs} />
              <Button
                icon="check"
                busy={isSettingReviewed}
                disabled={!visibleSelected.some((i) => !i.reviewed)}
                onClick={() => markReviewed(visibleSelected, true)}
              >
                {im.markReviewed}
              </Button>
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
                {im.autolabel}
              </Button>
              <Button
                icon="download"
                onClick={() => setExporting(visibleSelected.map((i) => i.id))}
              >
                {t.exporting.open}
              </Button>
              <Button icon="trash" onClick={() => setDeleting(visibleSelected)}>
                {im.delete}
              </Button>
              <span className={styles.vs} />
              <IconButton
                icon="close"
                label={im.clearSelection}
                onClick={() => setSel(NO_SELECTION)}
              />
            </div>
          )}
          {overlay}
        </div>
        {panel.on && (
          <aside
            className={styles.insp}
            aria-label={
              one
                ? one.originalName
                : many
                  ? im.panel.picked(visibleSelected.length)
                  : im.panel.data
            }
          >
            <IconButton
              icon="close"
              className={styles.inspClose}
              label={im.panel.hide}
              onClick={() => panel.set(false)}
            />
            {one
              ? inspector(one)
              : many
                ? pickedSummary(visibleSelected)
                : dataSummary()}
          </aside>
        )}
      </div>
      {deleting && (
        <DeleteImagesDialog
          session={session}
          datasetId={dataset.id}
          images={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            setSel(NO_SELECTION);
          }}
        />
      )}
      {(exporting ?? exportAsk) && (
        <ExportSheet
          session={session}
          datasetId={dataset.id}
          classes={classes}
          reviewed={images.filter((i) => i.reviewed).length}
          selectedIds={exporting ?? visibleSelected.map((i) => i.id)}
          sets={datasetSets}
          onClose={() => {
            setExporting(null);
            onExportAsked();
          }}
        />
      )}
      {sheet && (
        <AutolabelSheet
          session={session}
          datasetId={dataset.id}
          scope={sheet.scope}
          selectedIds={sheet.ids}
          notReviewedCount={notReviewed}
          allCount={images.length}
          models={models}
          weights={installedWeights}
          classes={classes}
          firstModel={sheet.model ?? firstModel}
          training={training}
          busy={busy || autolabel.running}
          pending={autolabel.isPending}
          error={autolabel.error}
          engineReady={engineReady}
          engineInstalling={engineInstalling}
          engineDone={engineDone}
          engineSize={engineSize}
          onGetEngine={onGetEngine}
          onViewComponents={() => {
            closeSheet();
            onViewComponents();
          }}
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
    </>
  );

  /** Boxes, or Empty for a reviewed image without any. */
  function stateText(img: ImageItem) {
    return imageState(img) === "empty"
      ? im.chips.empty
      : im.boxes(img.shapeCount);
  }

  /** D3-18 inspector with nothing picked: the data in short. */
  function dataSummary() {
    return (
      <>
        <h3 className={styles.inspHead}>{im.panel.data}</h3>
        <dl className={styles.kv}>
          <dt>{im.panel.images}</dt>
          <dd>{im.panel.count(dataset.imageCount)}</dd>
          <dt>{im.chips.nr}</dt>
          <dd>{im.panel.count(notReviewed)}</dd>
          <dt>{im.info.classes}</dt>
          <dd>{im.panel.classCount(classes.length)}</dd>
        </dl>
        <p className={styles.muted}>{im.panel.hint}</p>
      </>
    );
  }

  /** D3-18 inspector with several picked: how many and their review state; actions stay in the bar. */
  function pickedSummary(picked: ImageItem[]) {
    const nr = picked.filter((i) => imageState(i) === "nr").length;
    return (
      <>
        <h3 className={styles.inspHead}>{im.panel.picked(picked.length)}</h3>
        <dl className={styles.kv}>
          <dt>{im.chips.nr}</dt>
          <dd>{im.panel.count(nr)}</dd>
          <dt>{im.chips.reviewed}</dt>
          <dd>{im.panel.count(picked.length - nr)}</dd>
        </dl>
        <p className={styles.muted}>{im.panel.pickedHint}</p>
      </>
    );
  }

  /** UI-08 inspector: one picked image. */
  function inspector(img: ImageItem) {
    const nr = imageState(img) === "nr";
    const names = img.classIds.map((c) => className.get(c) ?? "").join(", ");
    return (
      <>
        <img
          className={styles.pv}
          src={mediaUrl(session, img.id, { thumb: true, windows })}
          alt=""
          width={img.width}
          height={img.height}
        />
        <div>
          <div className={styles.fn}>{img.originalName}</div>
          <div className={styles.stateRow}>
            <Badge tone={nr ? "warn" : "ok"}>
              {nr ? im.chips.nr : t.datasets.review.reviewed}
            </Badge>
            <span className={styles.muted}>{im.boxes(img.shapeCount)}</span>
          </div>
        </div>
        <dl className={styles.kv}>
          <dt>{im.info.source}</dt>
          <dd>
            {img.sourceName ? sourceName(sourceKey(img)) : im.sourceFiles}
            {img.source === "video" && (
              <div className={styles.muted}>
                {im.info.frame(clock(img.timeMs ?? 0), img.frameNo ?? 0)}
              </div>
            )}
          </dd>
          {names && (
            <>
              <dt>{im.info.classes}</dt>
              <dd>{names}</dd>
            </>
          )}
          <dt>{im.info.size}</dt>
          <dd>{`${img.width}×${img.height}`}</dd>
          <dt>{im.info.imported}</dt>
          <dd>
            {new Date(img.importedAt).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </dd>
        </dl>
        <Button onClick={() => open(img.id)}>{im.open}</Button>
        {/* D4-6: the right-click delete, findable; no shortcut (too easy to hit). */}
        <Button
          variant="danger"
          icon="trash"
          className={styles.inspDelete}
          onClick={() => setDeleting([img])}
        >
          {im.delete}
        </Button>
      </>
    );
  }
}
