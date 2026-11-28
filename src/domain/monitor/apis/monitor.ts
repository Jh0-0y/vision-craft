import type { Tick } from "@/domain/monitor/apis/monitor.dto";
import call from "@/shared/api";

export async function getMonitor() {
  return call<Tick>("get_monitor");
}

/** The popover is open: with no job, usage is read only while it is. */
export async function setUsageWatch(on: boolean) {
  return call<void>("set_usage_watch", { on });
}
