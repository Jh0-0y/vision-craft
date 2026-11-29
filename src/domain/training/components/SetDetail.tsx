import { useMemo, useState } from "react";

import styles from "@/domain/training/components/TrainingSets.module.css";
import ErrorNote from "@/domain/training/components/ErrorNote";
import { useImages } from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import type {
  SetBox,
  SetImageItem,
  SetItem,
  SetTile,
  Split,
  TileProgress,
} from "@/domain/training/apis/training.dto";
import {
  useTrainingSetItems,
  useTrainingSetSummary,
} from "@/domain/training/queries/training";
import Button, { IconButton } from "@/shared/components/ui/Button";
import { Badge, Chip } from "@/shared/components/ui/Chip";
import { Select } from "@/shared/components/ui/Field";
import { EmptyState, ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import useMenuEvent, { MENU } from "@/shared/hooks/useMenuEvent";
import { useFlag } from "@/domain/settings/queries/settings";
import { useVirtualGrid } from "@/shared/hooks/useVirtualGrid";
import { mediaUrl } from "@/utils/media";
import {
  canBuild,
  isBanner,
  missingInVal,
  overlapAlong,
} from "@/utils/trainingSet";

const windows = navigator.userAgent.includes("Windows");
type Kind = "all" | "objects" | "background";
/** One thumbnail: an image, or one used tile of it when the set is tiled. */
interface Entry {
  key: string;
  item: SetImageItem;
  tile: SetTile | null;
  boxes: SetBox[];
  background: boolean;
}
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An image (or the `crop` of it) at its own shape with its boxes. `cell` is the width / height
 * of the box it sits in (centered, letterboxed); without it the picture takes the full width. */
export function Pic({
  src,
  width,
  height,
  crop,
  boxes,
  colorOf,
  cell,
  children,
}: Readonly<{
  src: string;
  width: number;
  height: number;
  crop?: Rect;
  boxes: SetBox[];
  colorOf: (classId: string) => number | undefined;
  cell?: number;
  children?: React.ReactNode;
}>) {
  const c = crop ?? { x: 0, y: 0, w: width, h: height };
  const ar = c.w / c.h;
  const pct = (n: number) => `${n * 100}%`;
  const frame: React.CSSProperties =
    cell === undefined
      ? { width: "100%", aspectRatio: `${c.w} / ${c.h}` }
      : ar > cell
        ? {
            position: "absolute",
            inset: 0,
            margin: "auto",
            width: "100%",
            height: pct(cell / ar),
          }
        : {
            position: "absolute",
            inset: 0,
            margin: "auto",
            height: "100%",
            width: pct(ar / cell),
          };
  return (
    <span className={styles.pic} style={frame}>
      <img
        alt=""
        loading="lazy"
        src={src}
        style={{
          width: pct(width / c.w),
          height: pct(height / c.h),
          left: pct(-c.x / c.w),
          top: pct(-c.y / c.h),
        }}
      />
      {boxes.map((b, i) => {
        const color = colorOf(b.classId);
        return (
          <i
            key={i}
            className={styles.tb}
            style={{
              ...(color !== undefined ? swatch(color) : {}),
              left: pct(b.x),
              top: pct(b.y),
              width: pct(b.w),
              height: pct(b.h),
            }}
          />
        );
      })}
      {children}
    </span>
  );
}

/** px a tile shares with its neighbors across and down; the pulled-in edge tiles share more. */
function overlapOf(
  t: SetTile,
  img: SetImageItem,
  tile: { size: number; stride: number } | null,
): [number, number] {
  if (!tile) return [0, 0];
  return [
    overlapAlong(t.x, img.width, tile.size, tile.stride),
    overlapAlong(t.y, img.height, tile.size, tile.stride),
  ];
}

/** UI-34·35: what went into a set when it was made. Read only; Duplicate is the way to change it. */
export default function SetDetail({
  session,
  item,
  classes,
  progress,
  onBack,
  onDuplicate,
  onStartTraining,
  onOpenTraining,
  onOpenOriginal,
  onBuildAgain,
  onExport,
}: Readonly<{
  session: string;
  item: SetItem;
  /** Project classes, for their colours. */
  classes: LabelClass[];
  progress: TileProgress | null;
  onBack: () => void;
  onDuplicate: () => void;
  onStartTraining: () => void;
  onOpenTraining: () => void;
  onOpenOriginal: (imageId: string) => void;
  onBuildAgain: () => void;
  onExport: () => void;
}>) {
  const { t, locale } = useI18n();
  const ts = t.trainingSets;
  const dt = ts.detail;
  const fmt = (n: number) => n.toLocaleString(locale);
  const { set } = item;
  const tiled = set.tile !== null;
  const unit = tiled ? ts.sheet.tilesUnit : ts.sheet.imagesUnit;
  const { summary, error } = useTrainingSetSummary(session, set.id);
  const { items } = useTrainingSetItems(session, set.id);
  const { images } = useImages(session, set.datasetId, "");
  const nameOf = useMemo(
    () => new Map(images.map((i) => [i.id, i.originalName])),
    [images],
  );
  const colorOf = (id: string) => classes.find((c) => c.id === id)?.color;
  const [split, setSplit] = useState<Split>("train");
  const [kind, setKind] = useState<Kind>("all");
  const [classId, setClassId] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  // D3-18: only the person opens or closes the panel (⌥⌘I, its close button), kept across launches.
  const panel = useFlag("inspectorSet");
  useMenuEvent(MENU.command, (c) => {
    if (c === "show_inspector") panel.set(!panel.on);
  });
  const ready = set.files === "ready";

  // Tiled sets are looked at tile by tile: counts, filters and thumbnails (UI-35).
  const entries: Entry[] = items.flatMap((item): Entry[] =>
    item.tileList
      ? item.tileList.map((tile) => ({
          key: `${item.imageId}_${tile.idx}`,
          item,
          tile,
          boxes: tile.boxes,
          background: tile.boxes.length === 0,
        }))
      : [
          {
            key: item.imageId,
            item,
            tile: null,
            boxes: item.boxes,
            background: item.background !== null,
          },
        ],
  );
  const sideCount = (s: Split) =>
    entries.filter((e) => e.item.split === s).length;
  const shown = entries.filter(
    (e) =>
      e.item.split === split &&
      (kind === "all" || (kind === "objects") !== e.background) &&
      (classId === "" || e.boxes.some((b) => b.classId === classId)),
  );
  // Before the early return below: hooks run on every render.
  const {
    ref: gridRef,
    from: drawFrom,
    to: drawTo,
    pad,
  } = useVirtualGrid(shown.length);

  const head = (
    <div className={styles.phead}>
      <Button variant="plain" icon="chevron-left" onClick={onBack}>
        {ts.title}
      </Button>
      <h2 className={styles.ellipsis}>{set.name}</h2>
      <Badge tone="neutral">
        <Icon name="lock" size="sm" />
        {ts.readOnly}
      </Badge>
      <span className={styles.sp} />
      <Button
        icon="download"
        disabled={set.files === "building"}
        onClick={onExport}
      >
        {ts.export}
      </Button>
      <Button icon="copy" disabled={!ready} onClick={onDuplicate}>
        {ts.duplicate}
      </Button>
      <Button
        variant="primary"
        icon="play"
        disabled={!ready}
        onClick={onStartTraining}
      >
        {dt.startTraining}
      </Button>
    </div>
  );

  if (
    set.files === "failed" ||
    set.files === "deleted" ||
    set.files === "none"
  ) {
    return (
      <div className={styles.page}>
        {head}
        <EmptyState
          icon="alert-triangle"
          title={set.files === "failed" ? dt.failedTitle : dt.goneTitle}
          text={set.files === "failed" ? dt.failedText : dt.goneText}
          actions={
            canBuild(item) && (
              <Button variant="primary" onClick={onBuildAgain}>
                {ts.rebuild}
              </Button>
            )
          }
        />
      </div>
    );
  }

  const building = set.files === "building";
  const current = shown.find((e) => e.key === picked) ?? null;
  const nameOfEntry = (e: Entry) => {
    const name = nameOf.get(e.item.imageId) ?? "";
    return e.tile ? dt.tileName(stem(name), e.tile.idx) : name;
  };
  const missing = summary ? missingInVal(summary.warnings) : new Set<string>();
  const className = (id: string) =>
    set.classes.find((c) => c.classId === id)?.name ?? id;

  const card = (label: string, n: number, sub: React.ReactNode, u = unit) => (
    <div className={styles.rcard}>
      <span className={styles.rlabel}>{label}</span>
      <b className={styles.num}>
        {fmt(n)}
        {u}
      </b>
      <span className={styles.rsub}>{sub}</span>
    </div>
  );

  const bg = set.background;
  const settings = [
    set.reviewedOnly ? ts.sheet.reviewedOnly : ts.sheet.withNotReviewed,
    `train ${100 - set.valPct} : val ${set.valPct}`,
    set.tile
      ? ts.tileOverlapValue(
          set.tile.size,
          set.tile.size - set.tile.stride,
          true,
        )
      : dt.tileOff,
    `Seed ${set.seed}`,
    !bg
      ? dt.bgOff
      : dt.bg(fmt(item.background), unit, bg.picked.length, bg.autoFill, tiled),
  ].join(" · ");

  return (
    <div className={styles.page}>
      {head}
      <div className={styles.pbody}>
        {building ? (
          <div className={styles.rbuilding} role="status">
            <b>{ts.chip.building}</b>
            <span className={styles.rowBar}>
              <ProgressBar
                value={progress?.done ?? 0}
                max={progress?.total ?? 0}
                label={ts.chip.building}
              />
            </span>
            <span className={styles.muted}>
              {tiled ? ts.stepTiles : ts.stepFiles}
            </span>
          </div>
        ) : summary ? (
          <div className={styles.rcards}>
            {card(
              "train",
              tiled ? summary.trainTiles!.used : summary.train.images,
              dt.bgOf(
                fmt(
                  tiled ? summary.trainTiles!.empty : summary.train.background,
                ),
                unit,
              ),
            )}
            {card(
              "val",
              tiled ? summary.valTiles!.used : summary.val.images,
              dt.bgOf(
                fmt(tiled ? summary.valTiles!.empty : summary.val.background),
                unit,
              ),
            )}
            {card(
              dt.boxes,
              summary.train.boxes + summary.val.boxes,
              <span className={styles.fl}>
                {set.classes.map((c) => (
                  <span
                    key={c.classId}
                    className={styles.dot}
                    style={
                      colorOf(c.classId) !== undefined
                        ? swatch(colorOf(c.classId)!)
                        : undefined
                    }
                  />
                ))}
                {set.classes.map((c) => c.name).join("·")}
              </span>,
              dt.boxUnit,
            )}
            {card(
              dt.originals,
              summary.train.images + summary.val.images,
              tiled
                ? dt.toTiles(set.reviewedOnly)
                : set.reviewedOnly
                  ? ts.sheet.reviewedOnly
                  : ts.sheet.withNotReviewed,
              ts.sheet.imagesUnit,
            )}
          </div>
        ) : (
          error && <ErrorNote error={error} />
        )}
        {summary?.warnings.filter(isBanner).map((w) => (
          <span key={JSON.stringify(w)} className={styles.warnLine}>
            <Icon name="alert-triangle" size="sm" />
            {w.kind === "noTrainBoxes"
              ? ts.warn.noTrainBoxes
              : w.kind === "valEmpty"
                ? ts.warn.valEmpty
                : dt.noVal(className(w.classId))}
          </span>
        ))}
        <div className={styles.rset}>
          <span className={styles.muted}>{settings}</span>
          <span className={styles.sp} />
          {item.runs > 0 && (
            <button
              type="button"
              className={styles.linkb}
              onClick={onOpenTraining}
            >
              {dt.trainings(item.runs)} ›
            </button>
          )}
        </div>
        <div className={styles.rfilter}>
          <Segmented<Split>
            label={dt.split}
            value={split}
            onChange={setSplit}
            options={[
              { value: "train", label: `train ${fmt(sideCount("train"))}` },
              { value: "val", label: `val ${fmt(sideCount("val"))}` },
            ]}
          />
          <span className={styles.vsep} aria-hidden="true" />
          {(["all", "objects", "background"] as const).map((k) => (
            <Chip key={k} pressed={kind === k} onClick={() => setKind(k)}>
              {dt.kinds[k]}
            </Chip>
          ))}
          <Select
            aria-label={dt.classFilter}
            className={classId ? styles.on : undefined}
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
          >
            <option value="">{dt.classAll}</option>
            {set.classes.map((c) => (
              <option key={c.classId} value={c.classId}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        <div className={styles.rmain}>
          {shown.length === 0 ? (
            <EmptyState icon="filter" title={dt.noMatch} />
          ) : (
            <ul
              ref={gridRef}
              className={`${styles.pkgrid} ${tiled ? styles.square : ""}`}
              aria-label={dt.split}
            >
              {pad.before > 0 && (
                <li className={styles.spacer} style={{ height: pad.before }} />
              )}
              {shown.slice(drawFrom, drawTo).map((e) => (
                <li key={e.key} data-id={e.key}>
                  <button
                    type="button"
                    className={`${styles.pk} ${styles.rthumb} ${picked === e.key ? styles.pkOn : ""}`}
                    aria-pressed={picked === e.key}
                    onClick={() => setPicked(e.key)}
                    onDoubleClick={() => onOpenOriginal(e.item.imageId)}
                  >
                    <span className={styles.pkImg}>
                      <Pic
                        src={mediaUrl(session, e.item.imageId, {
                          thumb: true,
                          windows,
                        })}
                        width={e.item.width}
                        height={e.item.height}
                        crop={e.tile ?? undefined}
                        boxes={e.boxes}
                        colorOf={colorOf}
                        cell={tiled ? 1 : 4 / 3}
                      />
                      {e.background && (
                        <span className={styles.rbadge}>
                          <Badge tone="neutral">Background</Badge>
                        </span>
                      )}
                    </span>
                    <span className={styles.pkName}>
                      {nameOfEntry(e)}
                      {!e.background && ` · ${dt.boxN(e.boxes.length)}`}
                      {!e.tile &&
                        e.item.tiles !== null &&
                        ` · ${dt.tilesN(e.item.tiles)}`}
                    </span>
                  </button>
                </li>
              ))}
              {pad.after > 0 && (
                <li className={styles.spacer} style={{ height: pad.after }} />
              )}
            </ul>
          )}
          {panel.on && (
            <aside
              className={styles.rpanel}
              aria-label={current?.tile ? dt.tile : dt.image}
            >
              <IconButton
                icon="close"
                className={styles.rpanelClose}
                label={dt.hidePanel}
                onClick={() => panel.set(false)}
              />
              {/* D3-18: a pick that the filter drops leaves the panel open and says so. */}
              {!current ? (
                <p className={styles.help}>
                  {picked ? dt.pickedGone : dt.pickHint}
                </p>
              ) : (
                <>
                  <Pic
                    // A tile is cut from the original, sharp at this size (F22). shortcut: grid cells
                    // still crop the 320 px thumbnail (one original decoded per cell is too heavy).
                    src={mediaUrl(session, current.item.imageId, {
                      thumb: !current.tile,
                      windows,
                    })}
                    width={current.item.width}
                    height={current.item.height}
                    crop={current.tile ?? undefined}
                    boxes={current.boxes}
                    colorOf={colorOf}
                  />
                  <span className={styles.rlabel}>
                    {current.tile ? dt.tile : dt.image}
                  </span>
                  <b className={styles.ellipsis}>{nameOfEntry(current)}</b>
                  {(current.tile?.file ?? current.item.file) && (
                    <span className={`${styles.path} ${styles.muted}`}>
                      {current.tile?.file ?? current.item.file}
                    </span>
                  )}
                  {current.tile && (
                    <>
                      <Pic
                        src={mediaUrl(session, current.item.imageId, {
                          thumb: true,
                          windows,
                        })}
                        width={current.item.width}
                        height={current.item.height}
                        boxes={[]}
                        colorOf={colorOf}
                      >
                        {current.item.tileList?.map((t) => (
                          <i
                            key={t.idx}
                            className={
                              t.idx === current.tile!.idx
                                ? styles.tmOn
                                : styles.tm
                            }
                            style={{
                              left: `${(t.x / current.item.width) * 100}%`,
                              top: `${(t.y / current.item.height) * 100}%`,
                              width: `${(t.w / current.item.width) * 100}%`,
                              height: `${(t.h / current.item.height) * 100}%`,
                            }}
                          />
                        ))}
                      </Pic>
                      <span className={styles.help}>
                        {dt.tileWhere(
                          nameOf.get(current.item.imageId) ?? "",
                          ...overlapOf(current.tile, current.item, set.tile),
                        )}
                      </span>
                    </>
                  )}
                  {current.boxes.length > 0 && (
                    <table className={styles.rtab}>
                      <thead>
                        <tr>
                          <th>{ts.classCol}</th>
                          <th className={styles.r}>{dt.boxes}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {set.classes
                          .map((c) => ({
                            c,
                            n: current.boxes.filter(
                              (b) => b.classId === c.classId,
                            ).length,
                          }))
                          .filter((x) => x.n > 0)
                          .map(({ c, n }) => (
                            <tr key={c.classId}>
                              <td>
                                <span className={styles.fl}>
                                  <span
                                    className={styles.dot}
                                    style={
                                      colorOf(c.classId) !== undefined
                                        ? swatch(colorOf(c.classId)!)
                                        : undefined
                                    }
                                  />
                                  <span
                                    className={
                                      current.item.split === "val" &&
                                      missing.has(c.classId)
                                        ? styles.warnc
                                        : undefined
                                    }
                                  >
                                    {c.name}
                                  </span>
                                </span>
                              </td>
                              <td className={`${styles.r} ${styles.num}`}>
                                {n}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  )}
                  <span className={styles.help}>{dt.asMade}</span>
                  <Button onClick={() => onOpenOriginal(current.item.imageId)}>
                    {dt.openOriginal}
                  </Button>
                </>
              )}
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

/** File name without its extension ("IMG_4811.jpg" → "IMG_4811"). */
const stem = (name: string) => name.replace(/\.[^.]+$/, "");
