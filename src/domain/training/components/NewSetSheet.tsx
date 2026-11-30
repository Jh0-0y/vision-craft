import { useRef, useState } from "react";

import BgPick from "@/domain/training/components/BgPick";
import { TileFields } from "@/domain/training/components/TileFields";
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
  Advanced,
  Band,
  focusFirstInvalid,
  Group,
  Inset,
  Kv,
  RatioBar,
  Row,
  type StepMark,
  StepRail,
} from "@/shared/components/ui/DialogParts";
import { NumberInput, Switch, TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import Term from "@/shared/components/ui/Term";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import {
  type SetForm,
  autoName,
  bgTarget,
  formProblems,
  SET_STEPS,
  stepProblems,
  toNewSet,
} from "@/utils/trainingSet";
import { errorMessage } from "@/utils/errorMessage";

/** UI-29~32 as D3-03 (five steps, Background picked in the same sheet): a new Training Set from the chosen classes' Reviewed images. Duplicate fills it from `from`. */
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
  /** Installs the engine; `then` runs once it is in (D3: nothing more, Create stays the person's). */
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
  const [step, setStep] = useState(0);
  /** The Background picking draft; null when the step shows its fields. */
  const [draft, setDraft] = useState<string[] | null>(null);
  const pickButton = useRef<HTMLButtonElement>(null);
  const [more, setMore] = useState(false);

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
  const noImages = !none && !!base.preview && images === 0;
  const errs = stepProblems(problems, noImages, !!p?.valShort);
  const fixes = errs.filter(Boolean).length;
  // D9: wrong values keep Next / Create on (pressing goes to the value); only what can't be
  // done (no class, no images, val too short) turns them off.
  const valueErrs = stepProblems(
    problems.filter((x) => x !== "classes"),
    false,
    false,
  );
  const cantErrs = stepProblems(
    problems.filter((x) => x === "classes"),
    noImages,
    !!p?.valShort,
  );
  const needEngine = f.tile && !engineReady;
  const ready =
    !cantErrs.some(Boolean) &&
    !!base.preview &&
    images > 0 &&
    !base.isFetching &&
    !tiled.isFetching &&
    !pending &&
    !needEngine;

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
  const last = step === SET_STEPS - 1;
  const backToFields = () => {
    setDraft(null);
    setTimeout(() => pickButton.current?.focus());
  };
  const startPicking = () => {
    // A picked image that stopped being a candidate drops out here, as Rust drops it.
    const ids = new Set(candidates.map((c) => c.imageId));
    setDraft(f.picked.filter((id) => ids.has(id)));
  };

  const marks: StepMark[] = ns.steps.map((_, i) =>
    i === step ? "now" : errs[i] ? "error" : i < step ? "done" : "todo",
  );
  const summary = p ? (
    <>
      {ns.summary(fmt(split.train), fmt(split.val), fmt(total), unit)}
      {bgCount > 0 && ` ${ns.summaryBg(fmt(bgCount), unit)}`}
      {p.dropped > 0 && ` ${ns.summaryDropped(fmt(p.dropped), unit)}`}
    </>
  ) : null;
  const status =
    draft !== null
      ? {
          text: (
            <>
              <b className={styles.num}>{ts.pick.count(fmt(draft.length))}</b>
              {f.autoFill &&
                ` · ${ts.pick.fill(fmt(Math.max(0, bgTarget(images, f.autoPct) - draft.length)))}`}
            </>
          ),
        }
      : pending
        ? null
        : p?.valShort
          ? { tone: "danger" as const, text: ns.valShortShort }
          : fixes > 0
            ? { tone: "danger" as const, text: t.dialog.toFix(fixes) }
            : needEngine
              ? { tone: "warning" as const, text: ns.engineFirst }
              : summary && { text: summary };

  const engineBand = needEngine && (
    <Band
      tone="warning"
      title={ns.engineNeed(engineSize)}
      action={
        <Button
          icon="download"
          busy={engineInstalling}
          onClick={() => onGetEngine(() => {})}
        >
          {t.runs.getNow}
        </Button>
      }
    >
      {engineInstalling
        ? ns.engineGetting(engineDone, engineSize)
        : ns.engineBand}{" "}
      <Button
        variant="plain"
        className={styles.inlineBtn}
        onClick={onViewComponents}
      >
        {ns.viewComponents}
      </Button>
    </Band>
  );
  const failed = error ?? base.error ?? tiled.error;
  const errorBand = failed && (
    <Band tone="danger" title={errorMessage(failed, t.errors)} />
  );

  const steps = [
    // 1 Name and data
    <>
      <Group title={ns.name}>
        <Row
          label={ns.name}
          error={problems.includes("name") ? ts.problems.name : undefined}
        >
          <TextInput
            autoFocus
            className={styles.nameInput}
            aria-label={ns.name}
            value={name}
            aria-invalid={problems.includes("name") || undefined}
            onChange={(e) => set({ name: e.target.value, nameEdited: true })}
          />
        </Row>
      </Group>
      <Group title={ns.data}>
        <Row
          label={ns.classes}
          help={
            (!none &&
              base.preview &&
              !noImages &&
              ns.dataHelp(fmt(images), f.reviewedOnly)) ||
            undefined
          }
          error={
            (problems.includes("classes") && ns.noClass) ||
            (noImages && ns.noImages(f.reviewedOnly)) ||
            undefined
          }
        />
        <Inset>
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
        </Inset>
      </Group>
      <Band tone="neutral" title={ns.unchanged} />
    </>,
    // 2 Split
    <>
      <Group title={ns.splitGroup}>
        <Row
          label={ns.trainShare}
          help={ns.ratioHelp}
          error={
            p?.valShort
              ? p.valShort.kind === "oneGroup"
                ? ns.valShortOne
                : ns.valShortBig(fmt(p.valShort.groups))
              : problems.includes("trainPct")
                ? t.runs.outOfRange(50, 95)
                : undefined
          }
        >
          <NumberInput
            label={ns.trainShare}
            value={Number.isNaN(f.trainPct) ? null : f.trainPct}
            min={50}
            max={95}
            step={5}
            invalid={problems.includes("trainPct")}
            onChange={(v) => set({ trainPct: v })}
            onClear={() => set({ trainPct: NaN })}
            unit="%"
          />
        </Row>
      </Group>
      {p && (
        <div className={styles.ratioLine}>
          <RatioBar
            train={split.train}
            val={split.val}
            label={t.runs.form.split(fmt(split.train), fmt(split.val))}
          />
          <span className={styles.help}>
            {t.runs.form.split(fmt(split.train), fmt(split.val))}
          </span>
        </div>
      )}
    </>,
    // 3 Tiles
    <>
      {engineBand}
      <Group title={ns.tiling}>
        <Row label={ns.tileOn} help={ns.tileHelp}>
          <Switch
            checked={f.tile}
            aria-label={ns.tileOn}
            onChange={(v) => set({ tile: v })}
            label={null}
          />
        </Row>
        {f.tile && (
          <TileFields
            rows
            size={f.tileSize}
            overlap={f.overlap}
            max={1280}
            onChange={({ size, overlap }) =>
              set({
                ...(size !== undefined && { tileSize: size }),
                ...(overlap !== undefined && { overlap }),
              })
            }
          />
        )}
      </Group>
      {f.tile && p && base.preview && (
        <Group title={ns.result}>
          <Row
            label={ns.tiles}
            help={ns.tileCount(fmt(images), fmt(p.training))}
          >
            <b className={styles.num}>{ns.tilesValue(fmt(p.training))}</b>
          </Row>
        </Group>
      )}
    </>,
    // 4 Background
    <>
      <Group title="Background">
        <Row label={ns.addBg} help={ns.bgHelp}>
          <Switch
            checked={f.bg}
            aria-label={ns.addBg}
            onChange={(v) => set({ bg: v })}
            label={null}
          />
        </Row>
        {f.bg && (
          <Row
            sub
            label={ns.pickRow}
            help={
              f.picked.length === 0
                ? ns.pickedNone
                : ns.picked(fmt(p?.picked ?? f.picked.length), f.tile)
            }
          >
            <Button ref={pickButton} icon="images" onClick={startPicking}>
              {ns.pickBtn}
            </Button>
          </Row>
        )}
        {f.bg && (
          <Row sub label={ns.autoFill} help={ns.autoHelp}>
            <Switch
              checked={f.autoFill}
              aria-label={ns.autoFill}
              onChange={(v) => set({ autoFill: v })}
              label={null}
            />
          </Row>
        )}
        {f.bg && f.autoFill && (
          <Row
            sub
            label={ns.autoPct}
            help={
              <>
                {ns.maxPctHelp(
                  f.tile,
                  Number.isNaN(f.autoPct) ? "" : String(f.autoPct),
                  p ? fmt(bgCount) : "",
                  unit,
                )}
                {p &&
                  p.picked > 0 &&
                  ` ${ns.pickedPlusAuto(fmt(p.picked), fmt(p.auto))}`}
              </>
            }
            error={
              problems.includes("autoPct")
                ? t.runs.outOfRange(1, 30)
                : undefined
            }
          >
            <NumberInput
              label={ns.autoPct}
              value={Number.isNaN(f.autoPct) ? null : f.autoPct}
              min={1}
              max={30}
              invalid={problems.includes("autoPct")}
              onChange={(v) => set({ autoPct: v })}
              onClear={() => set({ autoPct: NaN })}
              unit="%"
            />
          </Row>
        )}
        {f.bg && f.autoFill && short && (
          <Inset>
            <span className={styles.warnLine} role="status">
              <Icon name="alert-triangle" size="sm" />
              {ns.short(fmt(bgCount), unit)}
            </span>
          </Inset>
        )}
      </Group>
    </>,
    // 5 Review (advanced folded)
    <>
      {engineBand}
      <Advanced
        changed={(f.seed !== defaults.seed ? 1 : 0) + (f.reviewedOnly ? 0 : 1)}
        open={more}
        onToggle={() => setMore((m) => !m)}
        onReset={() => set({ seed: defaults.seed, reviewedOnly: true })}
      >
        <Row
          label={<Term id="seed" />}
          help={ns.seedHelp}
          changed={f.seed !== defaults.seed}
          error={problems.includes("seed") ? ts.problems.seed : undefined}
        >
          <NumberInput
            label={t.terms.seed.name}
            value={Number.isNaN(f.seed) ? null : f.seed}
            min={0}
            max={4294967295}
            invalid={problems.includes("seed")}
            onChange={(v) => set({ seed: v })}
            onClear={() => set({ seed: NaN })}
          />
        </Row>
        <Row label={ns.reviewedOnly} changed={!f.reviewedOnly}>
          <Switch
            checked={f.reviewedOnly}
            aria-label={ns.reviewedOnly}
            onChange={(v) => set({ reviewedOnly: v })}
            label={null}
          />
        </Row>
      </Advanced>
      <Group title={ns.make}>
        <Inset>
          <Kv
            rows={[
              [ns.name, name],
              [ns.classes, chosenNames.join(" · ")],
              [ns.images, `${fmt(images)}${ns.imagesUnit}`],
              [ns.split, t.runs.form.split(fmt(split.train), fmt(split.val))],
              [ns.tiling, f.tile ? ns.tileKv(f.tileSize, f.overlap) : ns.off],
              [
                "Background",
                f.bg && p ? ns.bgKv(fmt(p.picked), fmt(p.auto)) : ns.off,
              ],
            ]}
          />
        </Inset>
      </Group>
    </>,
  ];

  const footer =
    draft !== null ? (
      <>
        <Button disabled={draft.length === 0} onClick={() => setDraft([])}>
          {ts.pick.reset}
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            set({ picked: draft });
            backToFields();
          }}
        >
          {ts.pick.done}
        </Button>
      </>
    ) : (
      <>
        <Button variant="plain" disabled={pending} onClick={onClose}>
          {ts.cancel}
        </Button>
        {step > 0 && (
          <Button disabled={pending} onClick={() => setStep(step - 1)}>
            {ns.back}
          </Button>
        )}
        {last ? (
          <Button
            variant="primary"
            busy={pending}
            disabled={!ready && !pending}
            onClick={(e) => {
              const box = e.currentTarget.closest("dialog");
              const i = valueErrs.findIndex(Boolean);
              if (i === -1) return onCreate(req);
              setStep(i);
              if (i === SET_STEPS - 1) setMore(true);
              setTimeout(() => focusFirstInvalid(box));
            }}
          >
            {ts.create}
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={cantErrs[step]}
            onClick={(e) => {
              if (!focusFirstInvalid(e.currentTarget.closest("dialog")))
                setStep(step + 1);
            }}
          >
            {ns.next}
          </Button>
        )}
      </>
    );

  return (
    <Dialog
      size="lg"
      title={ns.title}
      description={ns.desc}
      busy={pending}
      // Esc while picking goes back to the step; the draft is dropped.
      onClose={draft !== null ? backToFields : onClose}
      status={status}
      rail={
        <StepRail
          label={ns.stepsLabel}
          steps={ns.steps.map((title, i) => ({ title, mark: marks[i] }))}
          onPick={(i) => {
            setDraft(null);
            setStep(i);
          }}
        />
      }
      footer={footer}
    >
      {draft !== null ? (
        <BgPick
          session={session}
          datasetId={dataset.id}
          candidates={candidates}
          classes={classes}
          chosen={chosenNames}
          picked={draft}
          setPicked={(fn) => setDraft((d) => fn(d ?? []))}
          pastSets={pastSets}
          onBack={backToFields}
        />
      ) : (
        <>
          {errorBand}
          {steps[step]}
        </>
      )}
    </Dialog>
  );
}
