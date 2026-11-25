/** Sidebar sections in order (UI-C2): ⌘1~8 and View › Images … Inference pick them. */
export const SECTIONS = [
  "images",
  "classes",
  "sets",
  "train",
  "val",
  "compare",
  "models",
  "infer",
] as const;

export type Section = (typeof SECTIONS)[number];

/** Menu item ids of View › Images … Inference, same order as `SECTIONS` (menu.rs). */
const NAV_IDS = [
  "nav_images",
  "nav_classes",
  "nav_sets",
  "nav_training",
  "nav_validation",
  "nav_compare",
  "nav_models",
  "nav_inference",
];

/** The section a menu command opens, or null for other commands. */
export function navSection(command: string): Section | null {
  const i = NAV_IDS.indexOf(command);
  return i < 0 ? null : SECTIONS[i];
}
