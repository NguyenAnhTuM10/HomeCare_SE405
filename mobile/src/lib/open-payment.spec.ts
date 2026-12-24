/// <reference types="jest" />
import { dismissAuthSession, openAuthSessionAsync } from 'expo-web-browser';
import { Platform } from 'react-native';
import { openPayment } from './open-payment';

jest.mock('expo-web-browser', () => ({
  openAuthSessionAsync: jest.fn(),
  dismissAuthSession: jest.fn(),
}));
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));

const open = jest.mocked(openAuthSessionAsync);

describe('openPayment', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    Platform.OS = 'web';
  });
  afterEach(() => jest.useRealTimers());

  it('bản web: server có kết quả thì tự đóng cửa sổ cổng, lỗi mạng giữa chừng không làm dừng', async () => {
    open.mockReturnValue(new Promise(() => undefined));
    const isSettled = jest
      .fn()
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('mất mạng'))
      .mockResolvedValue(true);
    const done = openPayment('https://gate', 'homecare://x', isSettled);
    await jest.advanceTimersByTimeAsync(3000);
    expect(dismissAuthSession).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1500);
    await done;
    expect(dismissAuthSession).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(6000);
    expect(isSettled).toHaveBeenCalledTimes(3);
  });

  it('khách tự đóng cửa sổ thì xong ngay và thôi hỏi server', async () => {
    open.mockResolvedValue({ type: 'dismiss' } as never);
    const isSettled = jest.fn().mockResolvedValue(false);
    await openPayment('https://gate', 'homecare://x', isSettled);
    await jest.advanceTimersByTimeAsync(6000);
    expect(isSettled).not.toHaveBeenCalled();
  });

  it('điện thoại: để hệ điều hành đưa về app, không hỏi server', async () => {
    Platform.OS = 'android';
    open.mockResolvedValue({ type: 'success', url: 'homecare://x' } as never);
    const isSettled = jest.fn();
    await openPayment('https://gate', 'homecare://x', isSettled);
    expect(isSettled).not.toHaveBeenCalled();
    expect(dismissAuthSession).not.toHaveBeenCalled();
  });
});
