// Deduct the whole round trip so a slow response never extends the server's TTL.
export function expireFix(validForMs: number, started: number, hide: () => void) {
  const remaining = validForMs - (Date.now() - started);
  if (remaining <= 0) {
    hide();
    return;
  }
  return setTimeout(hide, remaining);
}
