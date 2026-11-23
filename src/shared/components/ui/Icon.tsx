import styles from "@/shared/components/ui/Icon.module.css";

/** Names in `public/icons.svg` (built by `scripts/build-icon-sprite.mjs`). */
export type IconName =
  | "alert-circle"
  | "alert-triangle"
  | "arrow-left"
  | "arrow-right"
  | "chart-line"
  | "check-circle"
  | "check"
  | "chevron-down"
  | "chevron-left"
  | "chevron-right"
  | "chevron-up"
  | "circle"
  | "close"
  | "copy"
  | "database"
  | "download"
  | "edit"
  | "external-link"
  | "filter"
  | "folder-open"
  | "folder-plus"
  | "folder"
  | "grid"
  | "hourglass"
  | "image"
  | "info"
  | "layers"
  | "loader"
  | "lock"
  | "menu"
  | "minus"
  | "more"
  | "pause"
  | "play"
  | "plus"
  | "redo"
  | "refresh"
  | "search"
  | "shield-check"
  | "shield"
  | "sidebar"
  | "sliders"
  | "sparkles"
  | "tag"
  | "trash"
  | "undo"
  | "upload"
  | "x-circle"
  | "zoom-in"
  | "zoom-out"
  | "bounding-box"
  | "cpu"
  | "database-plus"
  | "film"
  | "folder-x"
  | "gpu"
  | "hand"
  | "hard-drive"
  | "image-off"
  | "images"
  | "merge"
  | "mps"
  | "package"
  | "pointer"
  | "repeat"
  | "scan-eye"
  | "stop"
  | "weight";

/** Decorative line icon; color follows the text. Sizes are the token steps (16, 20, 24, 32). */
export default function Icon({
  name,
  size = "md",
}: Readonly<{ name: IconName; size?: "sm" | "md" | "lg" | "xl" }>) {
  return (
    <svg className={`${styles.icon} ${styles[size]}`} aria-hidden="true">
      <use href={`/icons.svg#${name}`} />
    </svg>
  );
}
