/**
 * A browser timer may not count the time a machine sleeps, so a long wait is cut into slices of at
 * most this long: after a sleep, only the slice in progress is left.
 */
const SLICE_MS = 15_000;

export interface ClockTimer {
  /** Ends the wait now if the clock says it is over; called when the page becomes visible. */
  check: () => void;
  cancel: () => void;
}

/**
 * Calls `onDue` once, `ms` from now by the clock (change `console-waits-when-sign-in-is-limited`,
 * design D2, "Sleep and network"). The slices are summed as well and the earlier end wins, so a
 * clock that was set back does not lengthen the wait.
 */
export function startClockTimer(ms: number, onDue: () => void): ClockTimer {
  const dueAt = Date.now() + ms;
  let counted = 0;
  let handle: ReturnType<typeof setTimeout> | null = null;

  const left = () => Math.min(dueAt - Date.now(), ms - counted);
  const cancel = () => {
    if (handle !== null) clearTimeout(handle);
    handle = null;
  };
  const finish = () => {
    cancel();
    onDue();
  };
  const arm = () => {
    const slice = Math.min(Math.max(left(), 0), SLICE_MS);
    handle = setTimeout(() => {
      counted += slice;
      if (left() <= 0) finish();
      else arm();
    }, slice);
  };
  arm();

  return {
    check: () => {
      if (handle !== null && left() <= 0) finish();
    },
    cancel,
  };
}
