import { useMemo, useState } from "react";

import { Menu } from "@tauri-apps/api/menu";

import styles from "@/domain/training/components/TrainingSets.module.css";
import { useImages } from "@/domain/dataset/queries/dataset";
import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import type { Candidate, SetItem } from "@/domain/training/apis/training.dto";
import Button from "@/shared/components/ui/Button";
import { Chip } from "@/shared/components/ui/Chip";
import { EmptyState } from "@/shared/components/ui/Feedback";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { useVirtualGrid } from "@/shared/hooks/useVirtualGrid";
import { mediaUrl } from "@/utils/media";
import { addPicked } from "@/utils/trainingSet";

const windows = navigator.userAgent.includes("Windows");
type Filter = "all" | "empty" | "other" | "checked";

/** UI-33 inside D3-03's step 4: Background picked by hand from the Reviewed images without
 *  a chosen class. The sheet holds the draft and its footer (Reset · Done Picking);
 *  Back and Esc drop the draft. */
export default function BgPick({
  session,
  datasetId,
  candidates,
  classes,
  chosen,
  picked,
  setPicked,
  pastSets,
  onBack,
}: Readonly<{
  session: string;
  datasetId: string;
  candidates: Candidate[];
  classes: LabelClass[];
  /** Names of the chosen classes (the empty state). */
  chosen: string[];
  picked: string[];
  setPicked: (f: (p: string[]) => string[]) => void;
  pastSets: SetItem[];
  onBack: () => void;
}>) {
  const { t, locale } = useI18n();
  const pk = t.trainingSets.pick;
  const fmt = (n: number) => n.toLocaleString(locale);
  const ids = useMemo(
    () => new Set(candidates.map((c) => c.imageId)),
    [candidates],
  );
  const [filter, setFilter] = useState<Filter>("all");
  const { images } = useImages(session, datasetId, "");
  const byId = useMemo(() => new Map(images.map((i) => [i.id, i])), [images]);
  const classOf = useMemo(
    () => new Map(classes.map((c) => [c.id, c])),
    [classes],
  );
  const on = new Set(picked);
  const empty = candidates.filter((c) => !c.other).length;
  const shown = candidates.filter((c) =>
    filter === "empty"
      ? !c.other
      : filter === "other"
        ? c.other
        : filter === "checked"
          ? on.has(c.imageId)
          : true,
  );

  const {
    ref: gridRef,
    from: drawFrom,
    to: drawTo,
    pad,
  } = useVirtualGrid(shown.length);
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const pastMenu = async () => {
    const menu = await Menu.new({
      items: [
        { id: "head", text: pk.pastHead, enabled: false },
        { item: "Separator" as const },
        ...pastSets.map((s) => {
          const list = s.set.background?.picked ?? [];
          return {
            id: s.set.id,
            text:
              list.length === 0
                ? `${s.set.name} — ${pk.pastNone}`
                : `${s.set.name} — ${pk.pastCount(fmt(list.length))}`,
            enabled: list.length > 0,
            action: () => setPicked((p) => addPicked(p, list, ids)),
          };
        }),
      ],
    });
    await menu.popup();
  };

  return (
    <>
      <Button
        variant="plain"
        icon="arrow-left"
        className={styles.backTo}
        autoFocus
        onClick={onBack}
      >
        {pk.backTo}
      </Button>
      <p className={styles.muted}>{pk.sub(fmt(candidates.length))}</p>
      <div className={styles.pickBar}>
        <Chip
          pressed={filter === "all"}
          count={candidates.length}
          onClick={() => setFilter("all")}
        >
          {pk.all}
        </Chip>
        <Chip
          pressed={filter === "empty"}
          count={empty}
          onClick={() => setFilter("empty")}
        >
          {pk.empty}
        </Chip>
        <Chip
          pressed={filter === "other"}
          count={candidates.length - empty}
          onClick={() => setFilter("other")}
        >
          {pk.other}
        </Chip>
        <Chip
          pressed={filter === "checked"}
          count={picked.length}
          onClick={() => setFilter("checked")}
        >
          {pk.checked}
        </Chip>
        <span className={styles.sp} />
        <Button
          variant="plain"
          icon="history"
          disabled={pastSets.length === 0}
          onClick={() => void pastMenu()}
        >
          {pk.past}
        </Button>
      </div>
      {candidates.length === 0 ? (
        <EmptyState
          icon="images"
          title={pk.noneTitle}
          text={pk.noneText(chosen.join("·"))}
        />
      ) : (
        <ul ref={gridRef} className={styles.pkgrid} aria-label={pk.title}>
          {pad.before > 0 && (
            <li className={styles.spacer} style={{ height: pad.before }} />
          )}
          {shown.slice(drawFrom, drawTo).map((c) => {
            const img = byId.get(c.imageId);
            const others = (img?.classIds ?? [])
              .map((id) => classOf.get(id))
              .filter((k) => k !== undefined);
            return (
              <li key={c.imageId} data-id={c.imageId}>
                <label
                  className={`${styles.pk} ${on.has(c.imageId) ? styles.pkOn : ""}`}
                >
                  <span className={styles.pkImg}>
                    <img
                      alt=""
                      loading="lazy"
                      src={mediaUrl(session, c.imageId, {
                        thumb: true,
                        windows,
                      })}
                    />
                    <input
                      type="checkbox"
                      className={styles.pkCb}
                      checked={on.has(c.imageId)}
                      onChange={() => toggle(c.imageId)}
                    />
                  </span>
                  <span className={styles.pkName}>
                    {img?.originalName ?? ""}
                  </span>
                  <span className={styles.pkSub}>
                    {c.other ? (
                      others.map((k) => (
                        <span key={k.id} className={styles.fl}>
                          <span
                            className={styles.dot}
                            style={swatch(k.color)}
                          />
                          {k.name}
                        </span>
                      ))
                    ) : (
                      <>
                        <Icon name="square" size="sm" />
                        {pk.emptyLabel}
                      </>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
          {pad.after > 0 && (
            <li className={styles.spacer} style={{ height: pad.after }} />
          )}
        </ul>
      )}
    </>
  );
}
