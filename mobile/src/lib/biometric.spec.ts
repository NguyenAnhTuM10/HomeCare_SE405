/// <reference types="jest" />
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import {
  biometricAvailable,
  disableBiometric,
  enableBiometric,
  isBiometricEnabled,
} from './biometric';

jest.mock('expo-local-authentication', () => ({
  __esModule: true,
  hasHardwareAsync: jest.fn(),
  isEnrolledAsync: jest.fn(),
  authenticateAsync: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({
  __esModule: true,
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const mocked = {
  hasHardware: jest.mocked(LocalAuthentication.hasHardwareAsync),
  isEnrolled: jest.mocked(LocalAuthentication.isEnrolledAsync),
  authenticate: jest.mocked(LocalAuthentication.authenticateAsync),
  getItem: jest.mocked(SecureStore.getItemAsync),
  setItem: jest.mocked(SecureStore.setItemAsync),
  deleteItem: jest.mocked(SecureStore.deleteItemAsync),
};

describe('biometric unlock (HC-46)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mocked.getItem.mockResolvedValue(null);
    mocked.setItem.mockResolvedValue(undefined);
    mocked.deleteItem.mockResolvedValue(undefined);
    mocked.hasHardware.mockResolvedValue(true);
    mocked.isEnrolled.mockResolvedValue(true);
    mocked.authenticate.mockResolvedValue({ success: true } as never);
  });

  it('requires both hardware and an enrolled biometric', async () => {
    await expect(biometricAvailable()).resolves.toBe(true);
    mocked.isEnrolled.mockResolvedValue(false);
    await expect(biometricAvailable()).resolves.toBe(false);
  });

  it('does not enable when the device has no enrolled biometric', async () => {
    mocked.hasHardware.mockResolvedValue(false);
    await expect(enableBiometric()).resolves.toBe('unavailable');
    expect(mocked.authenticate).not.toHaveBeenCalled();
    expect(mocked.setItem).not.toHaveBeenCalled();
  });

  it('does not enable when the user cancels the prompt', async () => {
    mocked.authenticate.mockResolvedValue({ success: false } as never);
    await expect(enableBiometric()).resolves.toBe('cancelled');
    expect(mocked.setItem).not.toHaveBeenCalled();
  });

  it('enables after a successful prompt and reads the flag back', async () => {
    await expect(enableBiometric()).resolves.toBe('enabled');
    expect(mocked.setItem).toHaveBeenCalledWith('homecare.biometric_enabled', '1');
    mocked.getItem.mockResolvedValue('1');
    await expect(isBiometricEnabled()).resolves.toBe(true);
  });

  it('disables by deleting the flag', async () => {
    await disableBiometric();
    expect(mocked.deleteItem).toHaveBeenCalledWith('homecare.biometric_enabled');
    mocked.getItem.mockResolvedValue(null);
    await expect(isBiometricEnabled()).resolves.toBe(false);
  });
});
