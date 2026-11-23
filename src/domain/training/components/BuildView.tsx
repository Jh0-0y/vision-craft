import styles from "@/domain/training/components/TrainingSets.module.css";
import type { TileProgress } from "@/domain/training/apis/training.dto";
import Button from "@/shared/components/ui/Button";
import { ProgressBar } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** S08b: making a set's files, or where it stopped. */
export default function BuildView({
  name,
  train,
  val,
  tiled,
  progress,
  error,
  onStop,
  onList,
  onRetry,
}: Readonly<{
  name: string;
  train: number;
  val: number;
  tiled: boolean;
  progress: TileProgress | null;
  /** Set when the build failed: the message to show. */
  error: string | null;
  onStop: () => void;
  onList: () => void;
  onRetry: () => void;
}>) {
  const { t, locale } = useI18n();
  const ts = t.trainingSets;
  const done = progress?.done ?? 0;
  const total = progress?.total ?? 0;
  const counts = total > 0 && (
    <span className={styles.num}>
      {`· ${done.toLocaleString(locale)} / ${total.toLocaleString(locale)}`}
    </span>
  );
  const last = tiled ? ts.stepTiles : ts.stepFiles;

  return (
    <div className={styles.making}>
      <div className={styles.makingCol} role="status">
        <h3>{error ? ts.failedTitle(name) : ts.making(name)}</h3>
        {!error && <ProgressBar value={done} max={total} label={last} />}
        <div className={styles.steps}>
          <div className={styles.done}>
            <Icon name="check" size="sm" />
            {ts.stepSnapshot}
          </div>
          <div className={styles.done}>
            <Icon name="check" size="sm" />
            {ts.stepSplit(train, val)}
          </div>
          <div className={error ? styles.bad : styles.now}>
            <Icon name={error ? "x-circle" : "loader"} size="sm" />
            {error ? `${last} · ${ts.stepStopped}` : last}
            {counts}
          </div>
        </div>
        {error && (
          <div className={styles.banner} role="alert">
            <span>{error}</span>
          </div>
        )}
        <div className={styles.acts}>
          {error ? (
            <>
              <Button onClick={onList}>{ts.toList}</Button>
              <Button variant="primary" onClick={onRetry}>
                {ts.retry}
              </Button>
            </>
          ) : (
            tiled && <Button onClick={onStop}>{ts.cancel}</Button>
          )}
        </div>
      </div>
    </div>
  );
}
