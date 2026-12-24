/** Danh sách người theo dõi hoặc đang theo dõi của một trang. */
import type { PersonPage, Relation } from '@homecare/shared';
import { router } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  ScreenHeader,
  Spacing,
  T,
  useGoBack,
} from '@/ui';
import { communityHref, useCommunityBase } from '@/features/community/base';
import { useCommunityPage } from '@/features/community/use-community-page';
import { Avatar } from './avatar';
import { listPeople } from './social-api';
import { relationLabel } from './social-logic';
import { useFollow } from './use-follow';

export function PeopleScreen({
  publicId,
  kind,
}: {
  publicId: string;
  kind: 'followers' | 'following';
}) {
  const base = useCommunityBase();
  const back = useGoBack(communityHref(base, `u/${publicId}`));
  const load = useCallback(
    async (cursor: string | undefined, signal: AbortSignal) => {
      const page = await listPeople(publicId, kind, cursor, signal);
      return { ...page, items: page.items.map((person) => ({ ...person, id: person.publicId })) };
    },
    [publicId, kind],
  );
  const page = useCommunityPage(`${kind}:${publicId}`, load);
  return (
    <Screen
      header={
        <ScreenHeader
          title={kind === 'followers' ? 'Người theo dõi' : 'Đang theo dõi'}
          onBack={back}
        />
      }
    >
      {page.items.map((person) => (
        <Person key={person.id} person={person} />
      ))}
      {page.loading ? (
        <LoadingState label="Đang tải danh sách" rows={2} />
      ) : page.error ? (
        <ErrorState error={page.cause} onRetry={page.retry} />
      ) : page.items.length === 0 ? (
        <EmptyState title="Chưa có ai ở đây" />
      ) : page.hasMore ? (
        <Button variant="secondary" label="Xem thêm" onPress={page.more} />
      ) : null}
    </Screen>
  );
}

function Person({ person }: { person: PersonPage['items'][number] }) {
  const base = useCommunityBase();
  const follow = useFollow(person.publicId, person.name, person.relation as Relation);
  return (
    <Card>
      <View style={styles.row}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push(communityHref(base, `u/${person.publicId}`))}
          style={styles.who}
        >
          <Avatar name={person.name} path={person.avatarPath} />
          <T kind="bodyBold" numberOfLines={1} style={styles.flex}>
            {person.name}
          </T>
        </Pressable>
        {follow.relation !== 'SELF' && (
          <Button
            variant="secondary"
            label={relationLabel(follow.relation)}
            onPress={follow.toggle}
          />
        )}
      </View>
      {follow.banner}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.two, minHeight: 48 },
  flex: { flex: 1 },
});
