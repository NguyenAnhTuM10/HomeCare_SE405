/**
 * Sheet rút tiền từ Ví về ngân hàng: số tiền, tài khoản nhận, và nhập lại mật khẩu. Tiền bị giữ ngay khi gửi,
 * HomeCare chuyển khoản sau.
 */
import { banks, bankCodes, type BankCode } from '@homecare/shared';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { Button, ChoiceChips, Field, Sheet, T } from '@/ui';
import { ApiError } from '@/lib/api-client';
import { useAction } from '../orders/use-action';
import { requestWithdrawal } from './social-api';
import { money } from './social-logic';
import { amountText, checkWithdrawal, emptyWithdrawal, type WithdrawDraft } from './withdraw-form';

export function WithdrawSheet({
  open,
  available,
  onClose,
  onDone,
}: {
  open: boolean;
  available: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState<WithdrawDraft>(emptyWithdrawal);
  const [showErrors, setShowErrors] = useState(false);
  const action = useAction();
  // Mất mạng rồi bấm lại dùng cùng khóa nên không thành hai yêu cầu; server đã trả lời thì lần sau là việc mới.
  const key = useRef(randomUUID());
  const checked = checkWithdrawal(draft, available);
  const errors = showErrors && 'errors' in checked ? checked.errors : {};
  const set = (part: Partial<WithdrawDraft>) => {
    action.clear();
    setDraft((now) => ({ ...now, ...part }));
  };
  // Mật khẩu là để xác nhận đúng một lần gửi: không để lại trong ô cho người cầm máy sau đó.
  const forgetPassword = () => setDraft((now) => ({ ...now, password: '' }));
  useEffect(() => {
    const leaving = AppState.addEventListener('change', (state) => {
      if (state !== 'active') forgetPassword();
    });
    return () => leaving.remove();
  }, []);
  const close = () => {
    forgetPassword();
    setShowErrors(false);
    action.clear();
    onClose();
  };
  const submit = () => {
    setShowErrors(true);
    if (!('input' in checked)) return;
    void action.run(async () => {
      try {
        await requestWithdrawal(checked.input, key.current);
      } catch (error) {
        if (error instanceof ApiError && error.status < 500) key.current = randomUUID();
        setShowErrors(false);
        throw error;
      } finally {
        forgetPassword();
      }
      key.current = randomUUID();
      setDraft(emptyWithdrawal);
      setShowErrors(false);
      onDone();
    });
  };
  return (
    <Sheet open={open} title="Rút tiền" onClose={close}>
      <Field
        label={`Số tiền (tối đa ${money(available)})`}
        keyboardType="number-pad"
        placeholder="100.000"
        value={draft.amount}
        onChangeText={(text) => set({ amount: amountText(text) })}
        error={errors.amount}
      />
      <Button
        label="Rút hết"
        variant="ghost"
        onPress={() => set({ amount: amountText(String(available)) })}
      />
      <T kind="bodyBold">Ngân hàng nhận</T>
      <ChoiceChips
        options={bankCodes}
        value={(draft.bankCode ?? '') as BankCode}
        onChange={(bankCode) => set({ bankCode })}
        format={(code) => banks[code]}
      />
      {errors.bankCode ? (
        <T kind="small" color="warning">
          {errors.bankCode}
        </T>
      ) : null}
      <Field
        label="Số tài khoản"
        keyboardType="number-pad"
        maxLength={24}
        value={draft.accountNumber}
        onChangeText={(accountNumber) => set({ accountNumber })}
        error={errors.accountNumber}
      />
      <Field
        label="Tên chủ tài khoản"
        autoCapitalize="characters"
        maxLength={80}
        value={draft.accountName}
        onChangeText={(accountName) => set({ accountName })}
        error={errors.accountName}
      />
      <Field
        label="Mật khẩu đăng nhập"
        secureTextEntry
        autoCapitalize="none"
        value={draft.password}
        onChangeText={(password) => set({ password })}
        error={errors.password}
      />
      <T kind="small" color="textSecondary">
        Kiểm tra kỹ số tài khoản: yêu cầu đã gửi thì không hủy được. Miễn phí chuyển khoản.
      </T>
      {action.error ? (
        <T kind="small" color="warning" accessibilityLiveRegion="polite">
          {action.error}
        </T>
      ) : null}
      <Button label="Gửi yêu cầu rút" loading={action.busy} onPress={submit} />
    </Sheet>
  );
}
