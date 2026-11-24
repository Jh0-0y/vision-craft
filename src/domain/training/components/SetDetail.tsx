import styles from "@/domain/training/components/TrainingSets.module.css";
import type { SetItem, Split } from "@/domain/training/apis/training.dto";
import { useTrainingSetSummary } from "@/domain/training/queries/training";
import ErrorNote from "@/domain/training/components/ErrorNote";
import Button from "@/shared/components/ui/Button";
import { Note } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import {
  backgroundHigh,
  isBanner,
  missingInVal,
  pct,
} from "@/utils/trainingSet";

/** S09: what went into a set, and what to watch out for. Read only. */
export default function SetDetail({
  session,
  item,
  onBack,
  onFix,
}: Readonly<{
  session: string;
  item: SetItem;
  onBack: () => void;
  onFix: () => void;
}>) {
  const { t, locale } = useI18n();
  const ts = t.trainingSets;
  const { set } = item;
  const { summary, error } = useTrainingSetSummary(session, set.id);
  const className = (id: string) =>
    set.classes.find((c) => c.classId === id)?.name ?? id;

  const head = (
    <div className={styles.phead}>
      <Button variant="plain" icon="chevron-left" onClick={onBack}>
        {ts.back}
      </Button>
      <h2>{set.name}</h2>
      <span className={styles.ro}>
        <Icon name="lock" size="sm" />
        {ts.readOnly}
      </span>
      <span className={styles.sp} />
      <Button onClick={onFix}>{ts.fixInDataset}</Button>
    </div>
  );
  if (!summary) {
    return (
      <div className={styles.page}>
        {head}
        <div className={styles.pbody}>
          {error && <ErrorNote error={error} />}
        </div>
      </div>
    );
  }

  const ws = summary.warnings;
  const missing = missingInVal(ws);
  const tiles = summary.trainTiles && summary.valTiles;
  const tileCount = tiles
    ? summary.trainTiles!.used + summary.valTiles!.used
    : 0;
  const bgCell = (
    split: Split,
    part: number,
    whole: number,
    onTiles: boolean,
  ) => (
    <td
      className={`${styles.r} ${styles.num} ${backgroundHigh(ws, split, onTiles) ? styles.warnc : ""}`}
    >
      {pct(part, whole)}%
    </td>
  );

  return (
    <div className={styles.page}>
      {head}
      <div className={styles.pbody}>
        {ws.filter(isBanner).map((w) => (
          <div key={JSON.stringify(w)} className={styles.banner} role="alert">
            {w.kind === "noTrainBoxes" && (
              <>
                <b>{ts.warn.noTrainBoxes}</b>
                <span>{ts.warn.noTrainBoxesText}</span>
              </>
            )}
            {w.kind === "valEmpty" && (
              <>
                <b>{ts.warn.valEmpty}</b>
                <span>{ts.warn.valEmptyText}</span>
              </>
            )}
            {w.kind === "classMissingInVal" && (
              <>
                <b>{ts.warn.classMissingInVal(className(w.classId))}</b>
                <span>{ts.warn.classMissingInValText}</span>
              </>
            )}
          </div>
        ))}
        <div className={styles.detail}>
          <div className={styles.stack}>
            <table className={styles.tbl}>
              <thead>
                <tr>
                  <th>{ts.classCol}</th>
                  <th className={styles.r}>train</th>
                  <th className={styles.r}>val</th>
                  <th className={styles.r}>{ts.valShare}</th>
                </tr>
              </thead>
              <tbody>
                {summary.classes.map((c) => {
                  const warn = missing.has(c.classId) ? styles.warnc : "";
                  return (
                    <tr key={c.classId}>
                      <td>{c.name}</td>
                      <td className={`${styles.r} ${styles.num}`}>
                        {c.trainBoxes.toLocaleString(locale)}
                      </td>
                      <td className={`${styles.r} ${styles.num} ${warn}`}>
                        {c.valBoxes.toLocaleString(locale)}
                      </td>
                      <td className={`${styles.r} ${styles.num} ${warn}`}>
                        {pct(c.valBoxes, c.trainBoxes + c.valBoxes)}%
                      </td>
                    </tr>
                  );
                })}
                <tr>
                  <td>{ts.negatives}</td>
                  <td className={`${styles.r} ${styles.num}`}>
                    {summary.train.negatives}
                  </td>
                  <td className={`${styles.r} ${styles.num}`}>
                    {summary.val.negatives}
                  </td>
                  <td className={`${styles.r} ${styles.num}`}>
                    {pct(
                      summary.val.negatives,
                      summary.train.negatives + summary.val.negatives,
                    )}
                    %
                  </td>
                </tr>
              </tbody>
            </table>
            <table className={styles.tbl}>
              <thead>
                <tr>
                  <th>{ts.boxesVsBackground}</th>
                  <th className={styles.r}>train</th>
                  <th className={styles.r}>{ts.trainBg}</th>
                  <th className={styles.r}>val</th>
                  <th className={styles.r}>{ts.valBg}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>{ts.originals}</td>
                  <td className={`${styles.r} ${styles.num}`}>
                    {summary.train.withBoxes} / {summary.train.negatives}
                  </td>
                  {bgCell(
                    "train",
                    summary.train.negatives,
                    summary.train.images,
                    false,
                  )}
                  <td className={`${styles.r} ${styles.num}`}>
                    {summary.val.withBoxes} / {summary.val.negatives}
                  </td>
                  {bgCell(
                    "val",
                    summary.val.negatives,
                    summary.val.images,
                    false,
                  )}
                </tr>
                {summary.trainTiles && summary.valTiles && (
                  <tr>
                    <td>{ts.tilesRow}</td>
                    <td className={`${styles.r} ${styles.num}`}>
                      {summary.trainTiles.used - summary.trainTiles.empty} /{" "}
                      {summary.trainTiles.empty}
                    </td>
                    {bgCell(
                      "train",
                      summary.trainTiles.empty,
                      summary.trainTiles.used,
                      true,
                    )}
                    <td className={`${styles.r} ${styles.num}`}>
                      {summary.valTiles.used - summary.valTiles.empty} /{" "}
                      {summary.valTiles.empty}
                    </td>
                    {bgCell(
                      "val",
                      summary.valTiles.empty,
                      summary.valTiles.used,
                      true,
                    )}
                  </tr>
                )}
              </tbody>
            </table>
            {ws.map((w) =>
              w.kind === "noValNegatives" ? (
                <Note key="neg">{ts.warn.noValNegatives}</Note>
              ) : w.kind === "backgroundHigh" ||
                w.kind === "tileBackgroundHigh" ? (
                <Note key={`${w.kind}-${w.split}`} tone="warning">
                  {ts.warn.background(w.split, w.pct, set.bgWarnPct)}
                </Note>
              ) : null,
            )}
          </div>
          <div className={styles.card}>
            <h3>{ts.record}</h3>
            <dl>
              <dt>{ts.recSnapshot}</dt>
              <dd className={styles.num}>
                {new Date(set.createdAt).toLocaleString(locale)}
              </dd>
              <dt>{ts.recImages}</dt>
              <dd className={styles.num}>
                {ts.recImagesValue(
                  summary.train.images,
                  summary.val.images,
                  summary.excludedUnlabeled,
                )}
              </dd>
              <dt>{t.datasets.info.review}</dt>
              <dd>{set.reviewedOnly ? ts.reviewedOnly : ts.withUnreviewed}</dd>
              <dt>{ts.recSplit}</dt>
              <dd className={styles.num}>
                {ts.recSplitValue(set.valPct, set.seed)}
              </dd>
              <dt>{ts.recTiles}</dt>
              <dd className={styles.num}>
                {set.tile
                  ? ts.recTilesValue(set.tile.size, set.tile.stride, tileCount)
                  : ts.none}
              </dd>
              <dt>{ts.recClasses}</dt>
              <dd className={styles.num}>
                {set.classes.map((c) => `${c.no} ${c.name}`).join(" · ")}
              </dd>
              <dt>{ts.recFiles}</dt>
              <dd className={styles.num}>
                {set.files === "ready"
                  ? formatBytes(item.bytes)
                  : set.files === "deleted"
                    ? ts.filesDeleted
                    : ts.filesFailed}
              </dd>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
