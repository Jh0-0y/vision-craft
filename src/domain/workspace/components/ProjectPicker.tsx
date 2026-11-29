import { useRef, useState } from "react";

import { revealProject } from "@/domain/workspace/apis/workspace";
import styles from "@/domain/workspace/components/Workspace.module.css";
import {
  useClearRecent,
  useForgetRecent,
  useLocateProject,
  useOpenProject,
  useOpeningProject,
  usePickWorkspace,
  useRecentProjects,
} from "@/domain/workspace/queries/workspace";
import Button from "@/shared/components/ui/Button";
import Dialog from "@/shared/components/ui/Dialog";
import Icon from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { type RecentRow, baseName, recentRows } from "@/utils/recent";

import { LogicalPosition } from "@tauri-apps/api/dpi";
import { Menu } from "@tauri-apps/api/menu";

/** UI-04 project picker and its menu (D1 2, 4). `bar`: the Mac top bar (the menu drops under the
 * button); otherwise the Windows sidebar head, unchanged (the menu opens at the pointer). */
export default function ProjectPicker({
  path,
  bar,
  windows,
  className,
  onNew,
  onYolo,
}: Readonly<{
  path: string;
  bar: boolean;
  windows: boolean;
  /** The Windows sidebar look. */
  className?: string;
  onNew: () => void;
  onYolo: () => void;
}>) {
  const { t } = useI18n();
  const p = t.project;
  const recent = useRecentProjects();
  const { open } = useOpenProject();
  const { pick } = usePickWorkspace();
  const forget = useForgetRecent();
  const locate = useLocateProject();
  const clear = useClearRecent();
  const opening = useOpeningProject();
  const [menuOpen, setMenuOpen] = useState(false);
  const [lost, setLost] = useState<RecentRow | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const name = baseName((bar && opening) || path);

  const showMenu = async () => {
    const { current, others } = recentRows(recent, path, p.folderMissing);
    const menu = await Menu.new({
      items: [
        // Not greyed out (D1 4-1): choosing it only closes the menu.
        { id: "current", text: current.text, checked: true },
        ...others.map((r) => ({
          id: `recent:${r.path}`,
          text: r.text,
          action: () => (r.missing ? setLost(r) : open(r.path)),
        })),
        ...(others.length > 0
          ? [
              { item: "Separator" as const },
              { id: "clear", text: p.clearRecent, action: clear },
            ]
          : []),
        { item: "Separator" as const },
        {
          id: "new",
          text: p.newProject,
          accelerator: "CmdOrCtrl+Shift+N",
          action: onNew,
        },
        {
          id: "open",
          text: p.openProject,
          accelerator: "CmdOrCtrl+O",
          action: () => pick(),
        },
        { id: "yolo", text: p.fromYolo, action: onYolo },
        { item: "Separator" as const },
        {
          id: "reveal",
          text: windows ? p.revealWin : p.reveal,
          action: () => void revealProject(),
        },
      ],
    });
    const at = button.current?.getBoundingClientRect();
    setMenuOpen(true);
    try {
      // D1 2: the menu's left edge on the button's, 4px under it.
      await (bar && at
        ? menu.popup(new LogicalPosition(at.left, at.bottom + 4))
        : menu.popup());
    } finally {
      setMenuOpen(false);
    }
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={bar ? styles.picker : className}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={bar ? p.pickerLabel(name) : p.menu}
        aria-busy={bar && opening ? true : undefined}
        disabled={bar && !!opening}
        title={bar ? (opening ?? path) : path}
        onClick={() => void showMenu()}
        // H14 5: ↓ opens the menu like a menu button.
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown") return;
          e.preventDefault();
          void showMenu();
        }}
      >
        {bar && opening ? (
          <span className={styles.pickerSpin} aria-hidden="true" />
        ) : (
          <Icon name="folder" size="sm" />
        )}
        <span>{name}</span>
        <Icon name="chevron-down" size="sm" />
      </button>
      {lost && (
        <Dialog
          size="alert"
          warn="warning"
          title={p.missingTitle(baseName(lost.path))}
          description={p.missingBody(lost.path)}
          onClose={() => setLost(null)}
          footer={
            <>
              <Button
                onClick={() => {
                  forget(lost.path);
                  setLost(null);
                }}
              >
                {p.removeRecent}
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setLost(null);
                  locate(lost.path);
                }}
              >
                {p.locate}
              </Button>
            </>
          }
        />
      )}
    </>
  );
}
