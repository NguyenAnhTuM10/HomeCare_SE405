export function cutoffAt(start: Date) {
  return start.getTime() - 3600000;
}
export function expiresAt(start: Date, emergency: boolean, now: number) {
  return new Date(Math.min(cutoffAt(start), now + (emergency ? 90000 : 600000)));
}
