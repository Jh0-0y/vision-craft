import { type ReactNode, useEffect, useId, useRef } from "react";

import icon1x from "@/assets/appicon/inapp-64.png";
import icon2x from "@/assets/appicon/inapp-128.png";
import btn from "@/shared/components/ui/Button.module.css";
import styles from "@/shared/components/ui/Dialog.module.css";

/**
 * Modal sheet (drops from under the toolbar) or alert (centered, small, app icon on top).
 * Native `<dialog>` gives the focus trap, inert background and Esc.
 * Enter presses the last footer button, unless it is the red destructive one.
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
  const foot = useRef<HTMLElement>(null);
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
      onKeyDown={(e) => {
        const el = e.target as HTMLElement;
        // isComposing: Enter that ends a Korean syllable is not a submit.
        // A field that handles Enter itself calls preventDefault; a form submits itself.
        if (
          e.key !== "Enter" ||
          e.nativeEvent.isComposing ||
          e.defaultPrevented ||
          ["BUTTON", "TEXTAREA", "SELECT", "A"].includes(el.tagName) ||
          el.closest("form")
        ) {
          return;
        }
        const last = foot.current?.querySelectorAll("button");
        const target = last?.[last.length - 1];
        if (
          !target ||
          target.disabled ||
          target.classList.contains(btn.destructive)
        ) {
          return;
        }
        e.preventDefault();
        target.click();
      }}
    >
      {kind === "alert" && (
        <img
          className={styles.icon}
          src={icon1x}
          srcSet={`${icon1x} 1x, ${icon2x} 2x`}
          alt=""
          width={40}
          height={40}
        />
      )}
      <header className={styles.head}>
        <h2 id={`${id}-title`}>{title}</h2>
        {description && <p id={`${id}-desc`}>{description}</p>}
      </header>
      {children && <div className={styles.body}>{children}</div>}
      {footer && (
        <footer ref={foot} className={styles.foot}>
          {footer}
        </footer>
      )}
    </dialog>
  );
}
