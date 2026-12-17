import { expireFix } from './expiry';
afterEach(() => {
  jest.useRealTimers();
});
it('expires even while the next poll hangs', () => {
  jest.useFakeTimers();
  const hide = jest.fn();
  expireFix(120000, Date.now() - 1000, hide);
  jest.advanceTimersByTime(118999);
  expect(hide).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(hide).toHaveBeenCalledTimes(1);
});
it('immediately hides late responses', () => {
  const hide = jest.fn();
  expireFix(500, Date.now() - 1000, hide);
  expect(hide).toHaveBeenCalled();
});
