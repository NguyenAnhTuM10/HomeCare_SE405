// Sheet báo lỗi và trả hàng: lý do, ghi chú và ít nhất một ảnh.
import { returnReasonSchema, type ReturnReason } from '@homecare/shared';
import { useState } from 'react';

import { PhotoInput, type LocalPhoto } from '@/components/PhotoInput';
import { Button, ChoiceRow, Field, Sheet, T } from '@/ui';
import { photoForm } from '@/features/technician/reports/report';
import { returnReasonLabels } from './order-logic';
import { openReturn, uploadReturnPhoto } from './orders-api';
import { useAction } from './use-action';

export function ReturnSheet({
  open,
  orderId,
  onClose,
  onDone,
}: {
  open: boolean;
  orderId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState<ReturnReason>('DEFECT');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<LocalPhoto[]>([]);
  const [picking, setPicking] = useState(false);
  const action = useAction();

  const send = () =>
    action.run(async () => {
      const photoKeys: string[] = [];
      for (const photo of photos)
        photoKeys.push(
          photo.key ?? (await uploadReturnPhoto(await photoForm(photo.uri, 'return.jpg'))),
        );
      await openReturn(orderId, { reason, note: note.trim(), photoKeys });
      onDone();
    });

  return (
    <Sheet open={open} title="Báo lỗi, trả hàng" onClose={onClose}>
      {returnReasonSchema.options.map((r) => (
        <ChoiceRow
          key={r}
          title={returnReasonLabels[r]}
          hint={r === 'CHANGE_OF_MIND' ? 'Người bán cần đồng ý, bạn chịu phí giao về' : undefined}
          selected={reason === r}
          onPress={() => setReason(r)}
        />
      ))}
      <Field
        label="Chuyện gì đã xảy ra?"
        multiline
        maxLength={1000}
        value={note}
        onChangeText={setNote}
      />
      <T kind="bodyBold">Ảnh hàng (1 tới 6 ảnh)</T>
      <PhotoInput photos={photos} onChange={setPhotos} onBusy={setPicking} max={6} />
      {action.error ? (
        <T kind="small" color="warning">
          {action.error}
        </T>
      ) : null}
      <Button
        label="Gửi yêu cầu"
        loading={action.busy}
        disabled={picking || !note.trim() || !photos.length}
        onPress={() => void send()}
      />
    </Sheet>
  );
}
