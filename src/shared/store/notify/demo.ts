import { ko } from "@/shared/i18n/ko";
import { useStore } from "@/shared/store/rootStore";

/** The eight D9-01 toast states on demand, for screenshots and checks without a real job.
 * Dev builds only: `window.vcToastDemo("running" | "unknown" | "stopping" | "folded" | "many" |
 * "done" | "stopped" | "failed" | "clear")`. Korean sample text whatever the app language. */
export type ToastDemo =
  | "running"
  | "unknown"
  | "stopping"
  | "folded"
  | "many"
  | "done"
  | "stopped"
  | "failed"
  | "clear";

export function toastDemo(state: ToastDemo) {
  const s = useStore.getState();
  const j = ko.notify.job;
  const al = ko.autolabel;
  const job = (id: string, pct: number | null, title: string) =>
    s.putJob({
      id,
      icon: id === "video" ? "film" : id === "import" ? "images" : "sparkles",
      title,
      pct,
      line:
        pct === null
          ? j.reading
          : `${al.progress(42, 120)} · ${ko.notify.left(180)}`,
      stop: {
        title: j.ask(title),
        text: j.kept.autolabel(42, 78),
        run: () => {},
      },
    });
  const end = { os: false } as const;
  switch (state) {
    case "running":
      return job("autolabel", 35, j.names.autolabel);
    case "unknown":
      return job("video", null, `${j.names.video} · site-cam-03.mp4`);
    case "stopping":
      job("autolabel", 35, j.names.autolabel);
      return s.markStopping("autolabel");
    case "folded":
      job("autolabel", 35, j.names.autolabel);
      return s.foldJob("autolabel", true);
    case "many":
      job("import", 37, j.names.files);
      job("get:engine", 34, j.get(ko.install.engine));
      job("video", 27, `${j.names.video} · site-cam-03.mp4`);
      return job("autolabel", 35, j.names.autolabel);
    case "done":
      return s.notify(
        {
          tone: "ok",
          icon: "sparkles",
          title: al.doneTitle,
          text: al.doneText(118, 2),
          actions: [{ label: al.reviewImages, run: () => {} }],
        },
        end,
      );
    case "stopped":
      return s.notify(
        {
          tone: "info",
          icon: "sparkles",
          title: al.stoppedTitle,
          text: al.stoppedText(42),
        },
        end,
      );
    case "failed":
      return s.notify(
        {
          tone: "err",
          icon: "film",
          title: j.failedTitle(j.names.video),
          text: ko.video.failed,
          actions: [{ label: ko.runs.viewLog, run: () => {} }],
        },
        end,
      );
    case "clear":
      for (const x of s.jobs) s.dropJob(x.id);
      for (const x of s.toasts) s.dismissToast(x.id);
      return s.foldJob("", false);
  }
}

if (import.meta.env.DEV) {
  (window as unknown as { vcToastDemo: typeof toastDemo }).vcToastDemo =
    toastDemo;
}
