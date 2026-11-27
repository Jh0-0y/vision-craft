import { useEffect, useRef, useState } from "react";

import BgPickSheet from "@/domain/training/components/BgPickSheet";
import ErrorNote from "@/domain/training/components/ErrorNote";
import styles from "@/domain/training/components/TrainingSets.module.css";
import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import type {
  Defaults,
  NewTrainingSet,
  SetItem,
  TrainingSet,
} from "@/domain/training/apis/training.dto";
import { useTrainingSetPreview } from "@/domain/training/queries/training";
import type { AppError } from "@/shared/api/common.dto";
import Button from "@/shared/components/ui/Button";
import { Chip } from "@/shared/components/ui/Chip";
import Dialog from "@/shared/components/ui/Dialog";
import {
  Checkbox,
  Field,
  NumberInput,
  Switch,
  TextInput,
} from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import {
  type SetForm,
  autoName,
  bgTarget,
  fitOverlap,
  formProblems,
  tileAxes,
  toNewSet,
} from "@/utils/trainingSet";

/** UI-29~32: a new Training Set from the chosen classes' Reviewed images. Duplicate fills it from `from`. */
export default function NewSetSheet({
  session,
  dataset,
  classes,
  defaults,
  from,
  pastSets,
  pending,
  error,
  engineReady,
  engineInstalling,
  engineDone,
  engineSize,
  onCreate,
  onGetEngine,
  onViewComponents,
  onClose,
}: Readonly<{
  session: string;
  dataset: Dataset;
  classes: LabelClass[];
  defaults: Defaults;
  /** Duplicate: the set whose settings fill the sheet. */
  from: TrainingSet | null;
  /** Sets whose hand-picked lists can be brought in (UI-33 ②). */
  pastSets: SetItem[];
  pending: boolean;
  error: AppError | null;
  engineReady: boolean;
  engineInstalling: boolean;
  /** Engine bytes downloaded so far, "" when unknown. */
  engineDone: string;
  /** The engine's download size, "" when unknown. */
  engineSize: string;
  onCreate: (n: NewTrainingSet) => void;
  /** Installs the engine; `then` runs once it is in. */
  onGetEngine: (then: () => void) => void;
  onViewComponents: () => void;
  onClose: () => void;
}>) {
  const { t, locale } = useI18n();
  const ts = t.trainingSets;
  const ns = ts.sheet;
  const fmt = (n: number) => n.toLocaleString(locale);
  const [day] = useState(() =>
    new Date().toLocaleDateString(locale, { month: "long", day: "numeric" }),
  );
  const [f, setF] = useState<SetForm>(() => {
    const ids = from
      ? from.classes.map((c) => c.classId)
      : classes.slice(0, 2).map((c) => c.id);
    return {
      name: from ? from.name : "",
      nameEdited: !!from,
      classIds: ids.filter((id) => classes.some((c) => c.id === id)),
      trainPct: from ? 100 - from.valPct : 100 - defaults.valPct,
      seed: from?.seed ?? defaults.seed,
      reviewedOnly: from?.reviewedOnly ?? true,
      tile: !!from?.tile,
      tileSize: from?.tile?.size ?? defaults.tileSize,
      // Sets keep their stride; the sheet asks for the overlap it leaves.
      overlap: from?.tile
        ? from.tile.size - from.tile.stride
        : defaults.tileSize - defaults.tileStride,
      bg: !!from?.background,
      picked: from?.background?.picked ?? [],
      autoFill: from?.background?.autoFill ?? true,
      autoPct: from?.background?.autoPct ?? defaults.bgAutoPct,
    };
  });
  const [more, setMore] = useState(false);
  const [picking, setPicking] = useState(false);
  const [askEngine, setAskEngine] = useState(false);
  /** Get Now pressed: Create runs once the engine is in. */
  const [waiting, setWaiting] = useState(false);
  const [sawInstall, setSawInstall] = useState(false);
  const pickButton = useRef<HTMLButtonElement>(null);

  const chosenNames = classes
    .filter((c) => f.classIds.includes(c.id))
    .map((c) => c.name);
  const name = f.nameEdited
    ? f.name
    : autoName(day, chosenNames, classes.length, ns.allWord, f.tile);
  const form = { ...f, name };
  const problems = formProblems(form);
  // Rust gets only valid values; the numbers keep the last answer meanwhile.
  const valid = problems.filter((p) => p !== "name").length === 0;
  const req = toNewSet(form, dataset.id, defaults.bgWarnPct);
  const off = { ...req, classIds: [] };
  const base = useTrainingSetPreview(
    session,
    valid ? { ...req, tile: null } : off,
  );
  const tiled = useTrainingSetPreview(session, valid ? req : off);
  const none = f.classIds.length === 0;
  const p = none ? undefined : tiled.preview;
  const images = none ? 0 : (base.preview?.training ?? 0);
  const candidates = none ? [] : (base.preview?.candidates ?? []);
  const unit = f.tile ? ns.tilesUnit : ns.imagesUnit;
  const bgCount = p ? p.picked + p.auto : 0;
  const split = { train: p?.train ?? 0, val: p?.val ?? 0 };
  const total = split.train + split.val;
  const target = p && f.bg && f.autoFill ? bgTarget(p.training, f.autoPct) : 0;
  const short = p && f.bg && f.autoFill && bgCount < target;
  const ready =
    problems.length === 0 &&
    !!base.preview &&
    images > 0 &&
    !base.isFetching &&
    !tiled.isFetching &&
    !pending &&
    !waiting;

  const set = (patch: Partial<SetForm>) => setF((x) => ({ ...x, ...patch }));
  const toggleClass = (id: string) =>
    set({
      classIds: f.classIds.includes(id)
        ? f.classIds.filter((c) => c !== id)
        : classes
            .map((c) => c.id)
            .filter((c) => c === id || f.classIds.includes(c)),
    });
  const all = classes.length > 0 && f.classIds.length === classes.length;

  const submit = () => {
    if (!ready) return;
    if (f.tile && !engineReady) {
      setAskEngine(true);
      return;
    }
    onCreate(req);
  };
  // Get Now: once the engine is in, Create runs; a failed install lets Create be pressed again.
  if (waiting && engineInstalling && !sawInstall) setSawInstall(true);
  if (waiting && sawInstall && !engineInstalling && !engineReady) {
    setWaiting(false);
    setSawInstall(false);
  }
  // The sheet may close while the engine comes in: then nothing is made.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  if (picking) {
    return (
      <BgPickSheet
        session={session}
        datasetId={dataset.id}
        candidates={candidates}
        classes={classes}
        chosen={chosenNames}
        picked={f.picked}
        target={f.autoFill ? bgTarget(images, f.autoPct) : 0}
        pastSets={pastSets}
        onDone={(picked) => {
          set({ picked });
          setPicking(false);
          requestAnimationFrame(() => pickButton.current?.focus());
        }}
        onCancel={() => {
          setPicking(false);
          requestAnimationFrame(() => pickButton.current?.focus());
        }}
      />
    );
  }

  const axes = tileAxes(1920, 1080, f.tileSize, f.tileSize - f.overlap);
  const tileOk =
    !problems.includes("tileSize") && !problems.includes("overlap");
  const advSummary = [
    `Seed ${Number.isNaN(f.seed) ? "" : f.seed}`,
    f.reviewedOnly ? ns.reviewedOnly : ns.withNotReviewed,
  ].join(" · ");

  return (
    <Dialog
      width="var(--sheet-width-wide)"
      title={ns.title}
      description={ns.unchanged}
      onClose={onClose}
      footer={
        <>
          <span className={styles.sum}>
            {waiting ? (
              engineDone && engineSize ? (
                ns.waitEngineOf(engineDone, engineSize)
              ) : (
                ns.waitEngine
              )
            ) : p ? (
              <>
                {ns.summary(fmt(split.train), fmt(split.val), fmt(total), unit)}
                {bgCount > 0 && (
                  <span className={styles.muted}>
                    {" "}
                    {ns.summaryBg(fmt(bgCount), unit)}
                  </span>
                )}
                {p.dropped > 0 && (
                  <span className={styles.muted}>
                    {" "}
                    {ns.summaryDropped(fmt(p.dropped), unit)}
                  </span>
                )}
                {p.valShort && (
                  <span className={styles.problem}>
                    {" "}
                    {p.valShort.kind === "oneGroup"
                      ? ns.valShortOne
                      : ns.valShortBig(fmt(p.valShort.groups))}
                  </span>
                )}
              </>
            ) : null}
          </span>
          <Button onClick={onClose}>{ts.cancel}</Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            {ts.create}
          </Button>
        </>
      }
    >
      <Field label={ns.name}>
        <TextInput
          autoFocus
          value={name}
          aria-invalid={problems.includes("name") || undefined}
          onChange={(e) => set({ name: e.target.value, nameEdited: true })}
        />
      </Field>

      <Field
        label={ns.data}
        group
        error={
          (problems.includes("classes") && ns.noClass) ||
          (!none &&
            base.preview &&
            images === 0 &&
            ns.noImages(f.reviewedOnly)) ||
          undefined
        }
        help={
          (!none && base.preview && ns.dataHelp(fmt(images), f.reviewedOnly)) ||
          undefined
        }
      >
        <div className={styles.chipRow}>
          <Chip
            pressed={all}
            onClick={() =>
              set({ classIds: all ? [] : classes.map((c) => c.id) })
            }
          >
            {ns.allClasses}
          </Chip>
          {classes.map((c) => (
            <Chip
              key={c.id}
              pressed={f.classIds.includes(c.id)}
              onClick={() => toggleClass(c.id)}
            >
              <span className={styles.dot} style={swatch(c.color)} />
              {c.name}
            </Chip>
          ))}
        </div>
      </Field>

      <Field label={ns.split} group help={ns.splitHelp}>
        <span className={styles.fl}>
          <span>train / val</span>
          <NumberInput
            label={ns.trainShare}
            value={Number.isNaN(f.trainPct) ? null : f.trainPct}
            min={50}
            max={95}
            step={5}
            invalid={problems.includes("trainPct")}
            onChange={(v) => set({ trainPct: v })}
            onClear={() => set({ trainPct: NaN })}
          />
          <span className={`${styles.num} ${styles.muted}`}>
            : {Number.isNaN(f.trainPct) ? "" : 100 - f.trainPct}
          </span>
        </span>
      </Field>

      <Field label={ns.tiling} group help={ns.tileHelp}>
        <Switch
          checked={f.tile}
          onChange={(v) => set({ tile: v })}
          label={<b>Tile</b>}
        />
      </Field>
      {f.tile && (
        <div className={styles.dep}>
          <span className={styles.fl}>
            <Term id="tileSize" />
            <NumberInput
              label={t.terms.tileSize.name}
              value={Number.isNaN(f.tileSize) ? null : f.tileSize}
              min={320}
              max={1280}
              step={32}
              invalid={problems.includes("tileSize")}
              // The overlap follows a valid tile down so it stays within half of it; values
              // typed on the way (6, 64 …) leave it alone.
              onChange={(v) =>
                set({
                  tileSize: v,
                  overlap:
                    v >= 320 && v <= 1280 && v % 32 === 0 && f.overlap > v / 2
                      ? Math.floor(v / 2)
                      : f.overlap,
                })
              }
              onClear={() => set({ tileSize: NaN })}
            />
            <span className={styles.muted}>px</span>
            <Term id="overlapPx" />
            <NumberInput
              label={t.terms.overlapPx.name}
              value={Number.isNaN(f.overlap) ? null : f.overlap}
              min={0}
              max={
                Number.isNaN(f.tileSize)
                  ? undefined
                  : Math.floor(f.tileSize / 2)
              }
              step={32}
              invalid={problems.includes("overlap")}
              onChange={(v) => set({ overlap: v })}
              onClear={() => set({ overlap: NaN })}
            />
            <span className={styles.muted}>px</span>
            {!problems.includes("tileSize") &&
              fitOverlap(f.tileSize) !== f.overlap && (
                <Button
                  variant="plain"
                  onClick={() => set({ overlap: fitOverlap(f.tileSize) })}
                >
                  {ns.fitOverlap(fitOverlap(f.tileSize))}
                </Button>
              )}
          </span>
          {tileOk ? (
            <div className={styles.tex}>
              <Icon name="grid" size="sm" />
              <span>
                {ns.tileExample}{" "}
                <b>{ns.tileAxes(axes.x, axes.y, axes.x * axes.y)}</b>{" "}
                {ns.tileEdge}
              </span>
            </div>
          ) : (
            <span className={styles.problem} role="alert">
              {problems.includes("tileSize")
                ? ns.tileBad
                : ns.overlapBad(f.tileSize)}
            </span>
          )}
          {p && base.preview && (
            <span className={styles.help}>
              {ns.tileCount(fmt(images), fmt(p.training))}
            </span>
          )}
        </div>
      )}

      <Field label="Background" group help={ns.bgHelp}>
        <Switch
          checked={f.bg}
          onChange={(v) => set({ bg: v })}
          label={ns.addBg}
        />
      </Field>
      {f.bg && (
        <div className={styles.dep}>
          <span className={styles.fl}>
            <Button
              ref={pickButton}
              icon="images"
              onClick={() => setPicking(true)}
            >
              {ns.pick}
            </Button>
            <span className={styles.muted}>
              {f.picked.length === 0
                ? ns.pickedNone
                : ns.picked(fmt(p?.picked ?? f.picked.length), f.tile)}
            </span>
          </span>
          <Checkbox
            checked={f.autoFill}
            onChange={(e) => set({ autoFill: e.target.checked })}
            label={ns.autoFill}
          />
          {f.autoFill && (
            <div className={styles.dep2}>
              <span className={styles.fl}>
                <span>{ns.upTo(f.tile)}</span>
                <NumberInput
                  label={ns.autoPct}
                  value={Number.isNaN(f.autoPct) ? null : f.autoPct}
                  min={1}
                  max={30}
                  invalid={problems.includes("autoPct")}
                  onChange={(v) => set({ autoPct: v })}
                  onClear={() => set({ autoPct: NaN })}
                />
                <span>
                  {ns.upToEnd(f.tile)}{" "}
                  {p && (
                    <b className={styles.num}>
                      = {fmt(bgCount)}
                      {unit}
                    </b>
                  )}
                </span>
                {p && p.picked > 0 && (
                  <span className={styles.muted}>
                    {ns.pickedPlusAuto(fmt(p.picked), fmt(p.auto))}
                  </span>
                )}
              </span>
              {short && (
                <span className={styles.warnLine} role="status">
                  <Icon name="alert-triangle" size="sm" />
                  {ns.short(fmt(bgCount), unit)}
                </span>
              )}
              <span className={styles.help}>{ns.autoHelp}</span>
            </div>
          )}
        </div>
      )}

      <div className={styles.advRow}>
        <button
          type="button"
          className={styles.advBtn}
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
        >
          <Icon name={more ? "chevron-down" : "chevron-right"} size="sm" />
          <b>{ns.advanced}</b>
          {!more && <span className={styles.muted}>{advSummary}</span>}
        </button>
      </div>
      {more && (
        <div className={styles.dep}>
          <span className={styles.fl}>
            <Term id="seed" />
            <TextInput
              inputMode="numeric"
              size={10}
              className={styles.seed}
              aria-label={t.terms.seed.name}
              aria-invalid={problems.includes("seed") || undefined}
              value={Number.isNaN(f.seed) ? "" : f.seed}
              onChange={(e) =>
                set({
                  seed: /^\d+$/.test(e.target.value)
                    ? Number(e.target.value)
                    : NaN,
                })
              }
            />
          </span>
          <Checkbox
            checked={f.reviewedOnly}
            onChange={(e) => set({ reviewedOnly: e.target.checked })}
            label={ns.reviewedOnly}
          />
        </div>
      )}
      {(error ?? base.error ?? tiled.error) && (
        <ErrorNote error={(error ?? base.error ?? tiled.error)!} />
      )}
      {askEngine && (
        <Dialog
          kind="alert"
          title={ns.engineTitle}
          description={ns.engineText(engineSize)}
          onClose={() => setAskEngine(false)}
          footer={
            <>
              <Button onClick={() => setAskEngine(false)}>{ts.cancel}</Button>
              <Button onClick={onViewComponents}>{ns.viewComponents}</Button>
              <Button
                variant="primary"
                autoFocus
                onClick={() => {
                  setAskEngine(false);
                  setSawInstall(false);
                  setWaiting(true);
                  // The request as it was when Get Now was pressed.
                  onGetEngine(() => {
                    if (!alive.current) return;
                    setWaiting(false);
                    onCreate(req);
                  });
                }}
              >
                {ns.getNow(engineSize)}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}
