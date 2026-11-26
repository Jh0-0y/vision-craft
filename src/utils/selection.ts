/** Grid selection (v2 B6): click, ⌘-click, Shift-click and drag boxes, like Finder. */
export interface Selection {
  ids: Set<string>;
  /** Where the next Shift range starts. */
  anchor: string | null;
}

export const NO_SELECTION: Selection = { ids: new Set(), anchor: null };

export interface Mods {
  /** ⌘ on macOS, Ctrl elsewhere. */
  toggle: boolean;
  shift: boolean;
}

/** `order` is the shown list; a Shift range runs along it. */
export function click(
  sel: Selection,
  order: string[],
  id: string,
  mods: Mods,
): Selection {
  if (mods.shift && sel.anchor !== null) {
    const a = order.indexOf(sel.anchor);
    const b = order.indexOf(id);
    if (a !== -1 && b !== -1) {
      const range = order.slice(Math.min(a, b), Math.max(a, b) + 1);
      const ids = mods.toggle ? new Set(sel.ids) : new Set<string>();
      for (const r of range) {
        ids.add(r);
      }

      return { ids, anchor: sel.anchor };
    }
  }
  if (mods.toggle) {
    const ids = new Set(sel.ids);
    if (!ids.delete(id)) {
      ids.add(id);
    }

    return { ids, anchor: id };
  }

  return { ids: new Set([id]), anchor: id };
}

/** A drag box picks `hit`; with ⌘ or Shift it adds to `base` (the selection when the drag began). */
export function marquee(
  base: Selection,
  hit: string[],
  add: boolean,
): Selection {
  const ids = add ? new Set(base.ids) : new Set<string>();
  for (const h of hit) {
    ids.add(h);
  }

  return { ids, anchor: hit[0] ?? base.anchor };
}

export function all(order: string[]): Selection {
  return { ids: new Set(order), anchor: order[0] ?? null };
}

/** Keeps only what is still shown (a filter or a delete can drop selected images). */
export function within(sel: Selection, order: string[]): string[] {
  return order.filter((id) => sel.ids.has(id));
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}
