import type { ComponentState } from "@/domain/components/apis/components.dto";
import type { EngineStatus } from "@/domain/engine/apis/engine.dto";

/** What a new empty project still needs (UI-02): the engine, FFmpeg and the first start weights. */
export function setupNeeded(
  engine: Pick<EngineStatus, "installed" | "updateNeeded" | "choice">,
  components: readonly Pick<ComponentState, "kind" | "installed">[],
) {
  const engineReady = !!engine.installed && !engine.updateNeeded;
  const ffmpeg = components.find((c) => c.kind === "ffmpeg");
  const weight = components.find((c) => c.kind === "weight");
  return (
    (!engineReady && engine.choice.variant !== null) ||
    [ffmpeg, weight].some(
      (c) => c && c.installed !== "yes" && c.installed !== "unavailable",
    )
  );
}
