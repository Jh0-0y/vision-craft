import type { Labels } from "@/domain/labeling/apis/labeling.dto";
import type { LabelDoc } from "@/utils/labelEdit";

export interface LabelEditor {
  /** Image being labeled; `null` when the labeling screen is closed. */
  imageId: string | null;
  /** Revision the edits start from; sent back on save. */
  baseRev: number | null;
  doc: LabelDoc;
  /** Undo history of this image, oldest first. */
  past: LabelDoc[];
  future: LabelDoc[];
  /** Goes up on every edit. Autosave stores the version it wrote. */
  version: number;
  savedVersion: number;
  selected: number | null;
}

export interface LabelEditorState {
  editor: LabelEditor;
  openLabels: (imageId: string, labels: Labels) => void;
  closeLabels: () => void;
  /** One undo step. */
  editLabels: (doc: LabelDoc, selected?: number | null) => void;
  undoLabels: () => void;
  redoLabels: () => void;
  selectShape: (index: number | null) => void;
  labelsSaved: (imageId: string, rev: number, version: number) => void;
}
