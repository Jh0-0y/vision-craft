import { createContext, type ReactNode, useContext } from "react";

import Button from "@/shared/components/ui/Button";
import styles from "@/shared/components/ui/PageHead.module.css";

const Below = createContext<ReactNode>(null);

/** D8-02: what goes right under every page head (error and update banners), set by the shell. */
export const PageHeadBelow = Below.Provider;

/** D8-01: the one 48-high head line of a page (title, then its tools); the shell's banners follow. */
export default function PageHead({
  children,
}: Readonly<{ children: ReactNode }>) {
  const below = useContext(Below);
  return (
    <>
      <header className={styles.head}>{children}</header>
      {below}
    </>
  );
}

/** A sub-screen's way back: ← and the parent's name, then a divider before the title (D8-05). */
export function PageBack({
  onClick,
  children,
}: Readonly<{ onClick: () => void; children: ReactNode }>) {
  return (
    <>
      <Button variant="plain" icon="arrow-left" onClick={onClick}>
        {children}
      </Button>
      <span className={styles.sep} />
    </>
  );
}

/** Pushes the tools after it to the head's right end. */
export function PageHeadGrow() {
  return <span className={styles.grow} />;
}
