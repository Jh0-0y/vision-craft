import { useDeferredValue, useState } from "react";

import type { Dataset } from "@/domain/dataset/apis/dataset.dto";
import styles from "@/domain/dataset/components/Datasets.module.css";
import {
  useHideImages,
  useImages,
  usePickAndImport,
} from "@/domain/dataset/queries/dataset";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { mediaUrl } from "@/utils/media";

// Windows webviews only load custom protocols through the http://<scheme>.localhost form.
const windows = navigator.userAgent.includes("Windows");

export default function ImageGrid({
  session,
  dataset,
}: Readonly<{ session: string; dataset: Dataset }>) {
  // hooks
  const { t } = useI18n();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // queries
  const { images, isLoading } = useImages(
    session,
    dataset.id,
    useDeferredValue(search),
  );
  const { pickAndImport, isLoading: isPicking } = usePickAndImport();
  const { hide, isLoading: isHiding } = useHideImages(session);

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  const visibleSelected = images.filter((i) => selected.has(i.id));

  return (
    <>
      <div className={styles.toolbar}>
        <h1>{dataset.name}</h1>
        <button
          type="button"
          disabled={isPicking}
          onClick={() => pickAndImport(dataset.id)}
        >
          {t.datasets.importImages}
        </button>
        <input
          type="search"
          aria-label={t.datasets.search}
          placeholder={t.datasets.search}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span>{t.datasets.shown(images.length, dataset.imageCount)}</span>
        {visibleSelected.length > 0 && (
          <button
            type="button"
            disabled={isHiding}
            onClick={() =>
              hide(
                {
                  datasetId: dataset.id,
                  imageIds: visibleSelected.map((i) => i.id),
                },
                { onSuccess: () => setSelected(new Set()) },
              )
            }
          >
            {t.datasets.hideSelected(visibleSelected.length)}
          </button>
        )}
      </div>
      {!isLoading && images.length === 0 ? (
        <p>{search ? t.datasets.noMatches : t.datasets.noImages}</p>
      ) : (
        <div className={styles.grid}>
          {images.map((img) => (
            <figure
              key={img.id}
              className={`${styles.cell} ${selected.has(img.id) ? styles.selected : ""}`}
            >
              <button
                type="button"
                aria-pressed={selected.has(img.id)}
                onClick={() => toggle(img.id)}
              >
                <img
                  src={mediaUrl(session, img.id, { thumb: true, windows })}
                  alt={img.originalName}
                  loading="lazy"
                  width={img.width}
                  height={img.height}
                />
              </button>
              <figcaption title={img.originalName}>
                {img.originalName}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </>
  );
}
