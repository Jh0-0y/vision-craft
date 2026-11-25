/**
 * What New Project asks the new project's first screen to do. Plain module state: the main
 * screen remounts for every project and reads it once with `takeJustMade()`.
 */
let pending = { firstRun: false, yolo: false };

export function setJustMade(v: { firstRun: boolean; yolo: boolean }) {
  pending = v;
}

export function takeJustMade() {
  const v = pending;
  pending = { firstRun: false, yolo: false };
  return v;
}
