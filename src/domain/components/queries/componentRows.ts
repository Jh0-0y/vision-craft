import type { ComponentState } from "@/domain/components/apis/components.dto";
import {
  type useDownloads,
  useComponents,
} from "@/domain/components/queries/components";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";
import type { useEngineInstall } from "@/domain/engine/queries/engine";
import type { IconName } from "@/shared/components/ui/Icon";
import { useI18n } from "@/shared/providers/i18n/I18nProvider";
import { formatBytes } from "@/utils/bytes";
import { errorMessage } from "@/utils/errorMessage";

export type Downloads = ReturnType<typeof useDownloads>;
export type EngineInstall = ReturnType<typeof useEngineInstall>;
export type ComponentRow = {
  key: string;
  icon: IconName;
  name: string;
  meta: string;
  state: "ok" | "run" | "err" | "off" | "get";
  /** 0~1; null for the engine when the app has no size for it. */
  share: number | null;
  line: string;
  error: string;
  resume: boolean;
  get: () => void;
  cancel: () => void;
};

/** UI-02 rows: the engine, FFmpeg and the first start weights, each with its state and its
 * get/cancel. UI-13 shows the engine and FFmpeg ones. */
export function useComponentRows(
  engine: EngineStatus,
  engineInstall: EngineInstall,
  downloads: Downloads,
) {
  const { t } = useI18n();
  const p = t.project;
  const { components, loaded } = useComponents();
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const weight = components.find((c) => c.kind === "weight");

  const engineBusy = engine.installing || engineInstall.line !== null;
  const rows: ComponentRow[] = [
    {
      key: "engine",
      icon: "cpu",
      name: t.install.engine,
      meta: p.engineMeta(
        engine.downloadBytes === null ? "" : formatBytes(engine.downloadBytes),
      ),
      state:
        engine.installed && !engine.updateNeeded
          ? "ok"
          : engineBusy
            ? "run"
            : engineInstall.error
              ? "err"
              : engine.choice.variant === null
                ? "off"
                : "get",
      // uv names only large files, so the share is a floor; it stays under 100% until the
      // install and the engine check end.
      share: engine.downloadBytes
        ? Math.min(0.99, engineInstall.done / engine.downloadBytes)
        : null,
      line:
        engine.downloadBytes && engineInstall.left !== null
          ? `${t.install.progress(formatBytes(engineInstall.done), formatBytes(engine.downloadBytes))} · ${t.install.left(engineInstall.left)}`
          : engineInstall.line || t.install.installing,
      error: engineInstall.error
        ? errorMessage(engineInstall.error, t.errors)
        : "",
      resume: false,
      get: () => engineInstall.install(engine.installed?.variant),
      cancel: engineInstall.cancel,
    },
    ...(
      [
        [ffmpeg, "film", "FFmpeg", p.ffmpegMeta],
        [weight, "download", p.weightsName, null],
      ] as const
    ).flatMap(([c, icon, name, meta]) =>
      c ? [componentRow(c, icon, name, meta)] : [],
    ),
  ];
  return { rows, components, loaded };

  function componentRow(
    c: ComponentState,
    icon: IconName,
    name: string,
    meta: ((size: string) => string) | null,
  ): ComponentRow {
    const prog = downloads.progress[c.name];
    const failed = downloads.failed[c.name];
    const total = prog?.total || c.bytes;
    const size = total > 0 ? formatBytes(total) : "";
    return {
      key: c.name,
      icon,
      name,
      meta: meta ? meta(size) : p.weightsMeta(c.name, size),
      state:
        c.installed === "yes"
          ? "ok"
          : prog
            ? "run"
            : failed
              ? "err"
              : c.installed === "unavailable"
                ? "off"
                : "get",
      share: prog && total > 0 ? prog.done / total : 0,
      line:
        prog && total > 0
          ? t.install.progress(formatBytes(prog.done), formatBytes(total)) +
            (prog.left ? ` · ${t.install.left(prog.left)}` : "")
          : "",
      error: failed ? errorMessage(failed, t.errors) : "",
      resume: c.installed === "partial",
      get: () => downloads.download(c.name),
      cancel: () => downloads.cancel(c.name),
    };
  }
}
