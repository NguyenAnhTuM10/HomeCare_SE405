// Sheet đánh giá đơn đã hoàn tất: 1 tới 5 sao và lời nhận xét.
import { Star } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, feel, Field, Icon, Sheet, T } from '@/ui';
import { reviewOrder } from './orders-api';
import { useAction } from './use-action';

export function ReviewSheet({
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
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const action = useAction();
  return (
    <Sheet open={open} title="Đánh giá đơn" onClose={onClose}>
      <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable
            key={n}
            accessibilityRole="radio"
            accessibilityLabel={`${n} sao`}
            accessibilityState={{ checked: rating === n }}
            onPress={() => {
              feel('select');
              setRating(n);
            }}
            style={{ width: 52, height: 52, alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon icon={Star} size="lg" color="primary" fill={n <= rating ? 'marker' : undefined} />
          </Pressable>
        ))}
      </View>
      <Field
        label="Nhận xét (không bắt buộc)"
        multiline
        maxLength={1000}
        value={comment}
        onChangeText={setComment}
      />
      {action.error ? (
        <T kind="small" color="warning">
          {action.error}
        </T>
      ) : null}
      <Button
        label="Gửi đánh giá"
        disabled={!rating}
        loading={action.busy}
        onPress={() =>
          void action.run(async () => {
            await reviewOrder(orderId, { rating, comment: comment.trim() || undefined });
            onDone();
          })
        }
      />
    </Sheet>
  );
}
