import { useMemo, useState } from "react";

import styles from "@/domain/training/components/TrainingSets.module.css";
import ErrorNote from "@/domain/training/components/ErrorNote";
import { useImages } from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import type {
  SetItem,
  Split,
  TileProgress,
} from "@/domain/training/apis/training.dto";
import {
  useTrainingSetItems,
  useTrainingSetSummary,
} from "@/domain/training/queries/training";
import Button from "@/shared/components/ui/Button";
import { Badge, Chip } from "@/shared/components/ui/Chip";
import { Select } from "@/shared/components/ui/Field";
import { EmptyState, ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import Segmented from "@/shared/components/ui/Segmented";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { mediaUrl } from "@/utils/media";
import { canBuild, isBanner, missingInVal } from "@/utils/trainingSet";

const windows = navigator.userAgent.includes("Windows");
type Kind = "all" | "objects" | "background";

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
  const ready = set.files === "ready";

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
      {/* shortcut: no export command yet; the save dialog comes with it (designer/PM). */}
      <Button icon="download" disabled>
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
  const sideCount = (s: Split) => items.filter((i) => i.split === s).length;
  const shown = items.filter(
    (i) =>
      i.split === split &&
      (kind === "all" ||
        (kind === "objects" ? i.background === null : i.background !== null)) &&
      (classId === "" || i.classIds.includes(classId)),
  );
  const current = shown.find((i) => i.imageId === picked) ?? null;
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
      ? `Tile ${set.tile.size}px · Overlap ${set.tile.overlapPct ?? "—"}%`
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
            <ul className={styles.pkgrid} aria-label={dt.split}>
              {shown.map((i) => (
                <li key={i.imageId}>
                  <button
                    type="button"
                    className={`${styles.pk} ${styles.rthumb} ${picked === i.imageId ? styles.pkOn : ""}`}
                    aria-pressed={picked === i.imageId}
                    onClick={() => setPicked(i.imageId)}
                    onDoubleClick={() => onOpenOriginal(i.imageId)}
                  >
                    <span className={styles.pkImg}>
                      <img
                        alt=""
                        loading="lazy"
                        src={mediaUrl(session, i.imageId, {
                          thumb: true,
                          windows,
                        })}
                      />
                      {i.background !== null && (
                        <span className={styles.rbadge}>
                          <Badge tone="neutral">Background</Badge>
                        </span>
                      )}
                    </span>
                    <span className={styles.pkName}>
                      {nameOf.get(i.imageId) ?? ""}
                      {i.background === null &&
                        ` · ${dt.boxN(i.classIds.length)}`}
                      {i.tiles !== null && ` · ${dt.tilesN(i.tiles)}`}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {current && (
            <aside className={styles.rpanel} aria-label={dt.image}>
              <img
                alt=""
                src={mediaUrl(session, current.imageId, {
                  thumb: true,
                  windows,
                })}
              />
              <span className={styles.rlabel}>{dt.image}</span>
              <b className={styles.ellipsis}>
                {nameOf.get(current.imageId) ?? ""}
              </b>
              {current.classIds.length > 0 && (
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
                        n: current.classIds.filter((x) => x === c.classId)
                          .length,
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
                                  current.split === "val" &&
                                  missing.has(c.classId)
                                    ? styles.warnc
                                    : undefined
                                }
                              >
                                {c.name}
                              </span>
                            </span>
                          </td>
                          <td className={`${styles.r} ${styles.num}`}>{n}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
              <span className={styles.help}>{dt.asMade}</span>
              <Button onClick={() => onOpenOriginal(current.imageId)}>
                {dt.openOriginal}
              </Button>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
