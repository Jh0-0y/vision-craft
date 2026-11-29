import { type ReactNode, useEffect, useId, useRef } from "react";

import appIcon from "@/assets/appicon/inapp-S.svg";
import btn from "@/shared/components/ui/Button.module.css";
import styles from "@/shared/components/ui/Dialog.module.css";
import Icon from "@/shared/components/ui/Icon";

export type DialogSize = "alert" | "sm" | "md" | "lg";

/**
 * Modal sheet (drops from under the toolbar) or alert (centered, small, app icon on top).
 * Native `<dialog>` gives the focus trap, inert background and Esc.
 * Enter presses the last footer button, unless it is the red destructive one (framed: only a primary one).
 * `size` turns on the D3 frame (four widths, head rule, footer status, Windows button order,
 * first focus, ⌘., focus back to the opener); a dialog without it keeps the older look
 * until H19d~e moves it over.
 */
export default function Dialog({
  kind = "sheet",
  size,
  width,
  title,
  description,
  footer,
  status,
  busy,
  aside,
  rail,
  warn,
  children,
  onClose,
}: Readonly<{
  kind?: "sheet" | "alert";
  size?: DialogSize;
  /** Overrides the kind's width: px (S05b sheet is 520) or a CSS value such as a token. */
  width?: number | string;
  title: ReactNode;
  description?: ReactNode;
  footer?: ReactNode;
  /** D3: the one line at the footer's left (summary, or what still needs fixing). */
  status?: { text: ReactNode; tone?: "warning" | "danger" | "ok" } | null;
  /** D3: working — Esc and ⌘. do nothing (the footer disables its own Cancel). */
  busy?: boolean;
  /** D3: the wide sheet's summary column on the right. */
  aside?: ReactNode;
  /** D3: the step list on the left. */
  rail?: ReactNode;
  /** D3 alert: a warning (or danger) mark on the app icon. */
  warn?: "warning" | "danger";
  children?: ReactNode;
  onClose: () => void;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  const foot = useRef<HTMLElement>(null);
  const id = useId();
  const alert = kind === "alert" || size === "alert";
  const framed = size !== undefined;

  useEffect(() => {
    const d = ref.current;
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    d?.showModal();
    if (d && framed) {
      // D3 first focus: an alert's main button (Cancel when it is red or off), a sheet's first field
      // or the body element marked data-autofocus.
      const buttons = foot.current?.querySelectorAll("button") ?? [];
      const last = buttons[buttons.length - 1];
      const field = d.querySelector<HTMLElement>(
        "[data-dialog-body] :is(input, select, textarea, [data-autofocus]):not(:disabled)",
      );
      const main =
        last && !last.disabled && last.classList.contains(btn.primary)
          ? last
          : undefined;
      // A sheet without a field (a list, a picture) starts on its main button, like an alert.
      const first = alert
        ? last?.disabled || last?.classList.contains(btn.destructive)
          ? buttons[0]
          : last
        : (field ?? main);
      const keep =
        !alert && document.activeElement?.matches("input, select, textarea");
      if (first && !keep) first.focus();
    }
    return () => {
      d?.close();
      if (framed && opener?.isConnected) opener.focus();
    };
    // Opened once; later prop changes do not move focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cls = [
    styles.dialog,
    styles[alert ? "alert" : "sheet"],
    framed && styles.framed,
    framed && styles[`size-${size}`],
    framed && rail && styles.steps,
  ]
    .filter(Boolean)
    .join(" ");
  const body = children && (
    <div className={styles.body} data-dialog-body="">
      {children}
    </div>
  );

  return (
    <dialog
      ref={ref}
      role={alert ? "alertdialog" : undefined}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-desc` : undefined}
      aria-busy={busy || undefined}
      className={cls}
      style={width ? { width } : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onKeyDown={(e) => {
        if (framed && e.key === "." && e.metaKey) {
          e.preventDefault();
          if (!busy) onClose();
          return;
        }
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
          target.classList.contains(btn.destructive) ||
          // D3: Enter is the main button; a framed dialog whose last button is not one (Cancel alone) ignores it.
          (framed && !target.classList.contains(btn.primary))
        ) {
          return;
        }
        e.preventDefault();
        target.click();
      }}
    >
      {alert && (
        <span className={styles.iconWrap}>
          <img
            className={styles.icon}
            src={appIcon}
            alt=""
            width={40}
            height={40}
          />
          {warn && (
            <span className={`${styles.badge} ${styles[warn]}`}>
              <Icon name="alert-triangle" size="sm" />
            </span>
          )}
        </span>
      )}
      <header className={styles.head}>
        <h2 id={`${id}-title`}>{title}</h2>
        {description && <p id={`${id}-desc`}>{description}</p>}
      </header>
      {framed && (rail || aside) ? (
        <div className={styles.columns}>
          {rail}
          {body}
          {aside && <aside className={styles.aside}>{aside}</aside>}
        </div>
      ) : (
        body
      )}
      {(footer || status) && (
        <footer ref={foot} className={styles.foot}>
          {framed ? (
            <>
              {status && (
                <span
                  className={`${styles.status} ${status.tone ? styles[status.tone] : ""}`}
                  role="status"
                >
                  {status.tone && (
                    <Icon
                      name={
                        status.tone === "ok"
                          ? "check-circle"
                          : status.tone === "warning"
                            ? "alert-triangle"
                            : "alert-circle"
                      }
                      size="sm"
                    />
                  )}
                  {status.text}
                </span>
              )}
              <span className={styles.buttons}>{footer}</span>
            </>
          ) : (
            footer
          )}
        </footer>
      )}
    </dialog>
  );
}
