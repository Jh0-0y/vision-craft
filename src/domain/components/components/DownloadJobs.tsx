import {
  type ComponentRow,
  type Downloads,
  type EngineInstall,
  useComponentRows,
} from "@/domain/components/queries/componentRows";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import useProgressJob from "@/shared/hooks/useProgressJob";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";

/** D9-01: each engine or component download in the main window's progress stack, wherever it
 * was started (Setup, Settings › Components, a sheet that needed it). */
export default function DownloadJobs({
  engine,
  engineInstall,
  downloads,
}: Readonly<{
  engine: EngineStatus;
  engineInstall: EngineInstall;
  downloads: Downloads;
}>) {
  const { rows } = useComponentRows(engine, engineInstall, downloads);
  // Weights past the first have no row; they show by file name.
  const extra = Object.values(downloads.progress)
    .filter((p) => !rows.some((r) => r.key === p.name))
    .map((p) => ({
      key: p.name,
      name: p.name,
      share: p.total > 0 ? p.done / p.total : null,
      line: "",
      cancel: () => downloads.cancel(p.name),
    }));
  return [...rows.filter((r) => r.state === "run"), ...extra].map((r) => (
    <DownloadJob key={r.key} row={r} />
  ));
}

function DownloadJob({
  row: r,
}: Readonly<{
  row: Pick<ComponentRow, "key" | "name" | "share" | "line" | "cancel">;
}>) {
  const { t } = useI18n();
  const j = t.notify.job;
  // A weight's row says 0 until the first progress tells its size.
  const known = r.share !== null && (r.share > 0 || r.line !== "");
  useProgressJob(`get:${r.key}`, {
    icon: "download",
    title: j.get(r.name),
    pct: known ? Math.floor(r.share! * 100) : null,
    line: r.line || t.monitor.preparing,
    stop: { title: j.ask(j.get(r.name)), text: j.kept.download, run: r.cancel },
  });
  return null;
}
