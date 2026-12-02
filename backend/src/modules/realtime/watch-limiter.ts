const MAX_IN_FLIGHT = 5;
const WINDOW_MS = 10_000;
const MAX_PER_WINDOW = 20;

interface WatchState {
  inFlight: number;
  windowStart: number;
  count: number;
}

/**
 * Per-socket limit on `*.watch`: each call can cost a database query in the module's access
 * checker, so one socket must not be able to flood it. At most MAX_IN_FLIGHT calls at once and
 * MAX_PER_WINDOW per WINDOW_MS (fixed window). The state belongs to the socket, so replicas do not
 * need to share it.
 */
export class WatchLimiter {
  private readonly states = new WeakMap<object, WatchState>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Returns the function that frees the slot, or null when the socket is over its limit. */
  take(socket: object): (() => void) | null {
    const now = this.now();
    let state = this.states.get(socket);
    if (!state) {
      state = { inFlight: 0, windowStart: now, count: 0 };
      this.states.set(socket, state);
    }
    if (now - state.windowStart >= WINDOW_MS) {
      state.windowStart = now;
      state.count = 0;
    }
    if (state.inFlight >= MAX_IN_FLIGHT || state.count >= MAX_PER_WINDOW) return null;

    state.inFlight += 1;
    state.count += 1;
    const owned = state;
    return () => {
      owned.inFlight -= 1;
    };
  }
}
