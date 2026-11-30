import { useEffect, useEffectEvent } from "react";

import type { ProgressJob } from "@/shared/store/notify/notify.state";
import { useStore } from "@/shared/store/rootStore";

/** Shows `job` in the progress stack while it is given (D9-01); null or unmount takes it away.
 * Put the end in `notify`: the card leaves and the end toast takes its place. */
export default function useProgressJob(
  id: string,
  job: Omit<ProgressJob, "id"> | null,
) {
  const putJob = useStore((s) => s.putJob);
  const dropJob = useStore((s) => s.dropJob);
  // The stop always runs the latest callback, so the store copy only changes with what shows.
  const stop = useEffectEvent(() => job?.stop?.run());
  const key = job ? JSON.stringify(job) : null;
  useEffect(() => {
    if (!job) {
      dropJob(id);
      return;
    }
    putJob({
      ...job,
      id,
      stop: job.stop && { ...job.stop, run: () => stop() },
    });
    // `key` stands for `job`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, key, putJob, dropJob]);
  useEffect(() => () => dropJob(id), [id, dropJob]);
}
