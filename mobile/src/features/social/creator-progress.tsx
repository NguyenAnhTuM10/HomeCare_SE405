/** Thẻ dành cho người chưa đủ theo dõi: còn bao nhiêu người nữa thì mở tiếp thị liên kết, và việc nên làm. */
import { CREATOR_MIN_FOLLOWERS } from '@homecare/shared';
import { View } from 'react-native';
import { Button, Card, Mascot, ProgressBar, Row, T } from '@/ui';

export function CreatorProgress({
  followerCount,
  onCompose,
}: {
  followerCount: number;
  /** Bỏ trống ở màn đã có sẵn nút đăng bài. */
  onCompose?: () => void;
}) {
  const need = CREATOR_MIN_FOLLOWERS + 1 - followerCount;
  return (
    <Card>
      <Row>
        <Mascot mood={need <= 5 ? 'cheer' : 'happy'} size={56} />
        <View style={{ flex: 1 }}>
          <T kind="heading">Còn {need} người theo dõi nữa</T>
          <T kind="small" color="textSecondary">
            Trên {CREATOR_MIN_FOLLOWERS} người theo dõi thì bạn mở được Trưng bày và nhận hoa hồng
            khi có người mua qua bài của bạn.
          </T>
        </View>
      </Row>
      <ProgressBar value={followerCount / (CREATOR_MIN_FOLLOWERS + 1)} />
      <T kind="small" color="textSecondary">
        Bạn đang có {followerCount} người theo dõi. Mẹo chăm nhà thật và video trước, sau thường
        được theo dõi nhiều nhất.
      </T>
      {onCompose ? <Button label="Đăng video" onPress={onCompose} /> : null}
    </Card>
  );
}
