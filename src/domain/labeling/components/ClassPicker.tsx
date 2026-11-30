import { useEffect, useRef, useState } from "react";

import type { LabelClass } from "@/domain/labeling/apis/labeling.dto";
import { swatch } from "@/domain/labeling/components/ClassPanel";
import classStyles from "@/domain/labeling/components/Classes.module.css";
import styles from "@/domain/labeling/components/Labeling.module.css";
import { useCreateClass } from "@/domain/labeling/queries/labeling";
import Button from "@/shared/components/ui/Button";
import { TextInput } from "@/shared/components/ui/Field";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

const norm = (s: string) => s.trim().toLowerCase();

/** UI-23 class popover: typing filters the classes, ↵ picks the one of that name or creates
 * it, Esc or a click outside closes. */
export default function ClassPicker({
  session,
  datasetId,
  classes,
  current,
  onPick,
  onClose,
}: Readonly<{
  session: string;
  datasetId: string;
  classes: LabelClass[];
  current?: string;
  onPick: (id: string) => void;
  onClose: () => void;
}>) {
  const { t } = useI18n();
  const d = t.labeling.detail;
  const ref = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const { create, isLoading } = useCreateClass(session);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [onClose]);

  const name = text.trim();
  const same = classes.find((c) => norm(c.name) === norm(name));
  const shown = classes.filter((c) => norm(c.name).includes(norm(name)));

  const commit = () => {
    if (same) {
      onPick(same.id);
    } else if (name && !isLoading) {
      create({ datasetId, name }, { onSuccess: (c) => onPick(c.id) });
    }
  };

  return (
    <div
      ref={ref}
      className={styles.picker}
      role="dialog"
      aria-label={d.classLabel}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <TextInput
        aria-label={d.classLabel}
        aria-invalid={!!same || undefined}
        placeholder={d.classLabel}
        // The popover opens to type a name.
        autoFocus
        value={text}
        maxLength={64}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      {classes.length === 0 ? (
        <p className={styles.pickerHelp}>{d.first}</p>
      ) : same ? (
        <p className={classStyles.err}>
          <Icon name="alert-circle" size="sm" />
          {d.exists(same.name)}
        </p>
      ) : (
        name && <p className={styles.pickerHelp}>{d.noMatch(name)}</p>
      )}
      {name && !same && (
        // No "next color" line: Rust counts deleted classes for the color, the screen can't.
        <Button
          variant="primary"
          icon="tag-plus"
          busy={isLoading}
          onClick={commit}
        >
          {d.create(name)}
        </Button>
      )}
      {shown.length > 0 && (
        <div className={styles.pickerList}>
          {shown.map((c) => (
            <button
              key={c.id}
              type="button"
              className={styles.pickerItem}
              aria-current={c.id === current || undefined}
              data-match={c.id === same?.id || undefined}
              onClick={() => onPick(c.id)}
            >
              <span className={styles.swatch} style={swatch(c.color)} />
              <span className={styles.label}>{c.name}</span>
              {classes.indexOf(c) < 9 && <kbd>{classes.indexOf(c) + 1}</kbd>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
