import { useEffect } from "react";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getMonitor } from "@/domain/monitor/apis/monitor";
import {
  MONITOR_TICK_EVENT,
  type Tick,
} from "@/domain/monitor/apis/monitor.dto";

import { listen } from "@tauri-apps/api/event";

export const MONITOR_QUERY_KEY = ["monitor"];

const IDLE: Tick = { job: null, usage: null, warn: false, run: null };

/** The last tick, kept live by `monitor://tick`. */
export function useMonitor(): Tick {
  const queryClient = useQueryClient();
  const { data } = useQuery<Tick>({
    queryKey: MONITOR_QUERY_KEY,
    queryFn: getMonitor,
  });
  useEffect(() => {
    const un = listen<Tick>(MONITOR_TICK_EVENT, (e) =>
      queryClient.setQueryData(MONITOR_QUERY_KEY, e.payload),
    );
    return () => void un.then((fn) => fn());
  }, [queryClient]);
  return data ?? IDLE;
}
