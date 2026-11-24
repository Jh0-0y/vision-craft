import { type ReactNode, useEffect, useId, useRef } from "react";

import styles from "@/shared/components/ui/Dialog.module.css";

/**
 * Modal sheet (drops from under the toolbar) or alert (centered, small).
 * Native `<dialog>` gives the focus trap, inert background and Esc.
 */
export default function Dialog({
  kind = "sheet",
  width,
  title,
  description,
  footer,
  children,
  onClose,
}: Readonly<{
  kind?: "sheet" | "alert";
  /** Overrides the kind's width: px (S05b sheet is 520) or a CSS value such as a token. */
  width?: number | string;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  onClose: () => void;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      role={kind === "alert" ? "alertdialog" : undefined}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-desc` : undefined}
      className={`${styles.dialog} ${styles[kind]}`}
      style={width ? { width } : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className={styles.head}>
        <h2 id={`${id}-title`}>{title}</h2>
        {description && <p id={`${id}-desc`}>{description}</p>}
      </header>
      {children && <div className={styles.body}>{children}</div>}
      {footer && <footer className={styles.foot}>{footer}</footer>}
    </dialog>
  );
}
