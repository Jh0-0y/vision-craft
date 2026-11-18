import { type ReactNode, useEffect, useRef } from "react";

import styles from "@/shared/components/ui/Dialog.module.css";

/**
 * Modal sheet (drops from under the toolbar) or alert (centered, small).
 * Native `<dialog>` gives the focus trap, inert background and Esc.
 */
export default function Dialog({
  kind = "sheet",
  title,
  description,
  footer,
  children,
  onClose,
}: Readonly<{
  kind?: "sheet" | "alert";
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
  onClose: () => void;
}>) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    d?.showModal();
    return () => d?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={`${styles.dialog} ${styles[kind]}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className={styles.head}>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </header>
      {children && <div className={styles.body}>{children}</div>}
      {footer && <footer className={styles.foot}>{footer}</footer>}
    </dialog>
  );
}
