/** A row of the project menu (UI-04, D1 4). */
export interface RecentRow {
  path: string;
  text: string;
  missing: boolean;
}

/** Last part of a path, either slash. */
export const baseName = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? path;

const parentName = (path: string) => {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.at(-2) ?? "";
};

/** The open project, then the other recent ones newest first. A name two or more rows share
 * gets " — <parent folder>"; a gone folder gets " — <missing>" (D1 4-3, 4-4). */
export function recentRows(
  recent: readonly { path: string; name: string; missing: boolean }[],
  current: string,
  missing: string,
): { current: RecentRow; others: RecentRow[] } {
  const rows = [
    recent.find((r) => r.path === current) ?? {
      path: current,
      name: baseName(current),
      missing: false,
    },
    ...recent.filter((r) => r.path !== current),
  ];
  const count = new Map<string, number>();
  for (const r of rows) count.set(r.name, (count.get(r.name) ?? 0) + 1);
  const [first, ...others] = rows.map((r) => {
    let text = r.name;
    if ((count.get(r.name) ?? 0) > 1) text += ` — ${parentName(r.path)}`;
    if (r.missing) text += ` — ${missing}`;
    return { path: r.path, text, missing: r.missing };
  });
  return { current: first, others };
}
