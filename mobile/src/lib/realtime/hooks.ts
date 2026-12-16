import type { RoomKind, ServerEvent } from '@homecare/shared';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { createRealtimeClient } from './realtime-client';

export const realtime = createRealtimeClient();

/**
 * Keeps the socket open while signed in and the app is not in the background. Mount once, in the
 * root layout. Coming back to the foreground reconnects, which runs `useRealtimeReconnect`.
 */
export function useRealtimeConnection(signedIn: boolean): void {
  useEffect(() => {
    if (!signedIn) return;
    if (AppState.currentState !== 'background') realtime.start();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') realtime.start();
      else if (state === 'background') realtime.stop();
    });
    return () => {
      subscription.remove();
      realtime.stop();
    };
  }, [signedIn]);
}

/** `useRealtime(ServerEvent.CHAT_MESSAGE_CREATED, (message: ChatMessage) => ...)` */
export function useRealtime<T>(event: ServerEvent, handler: (payload: T) => void): void {
  const handlerRef = useRef(handler);
  useEffect(() => {
    handlerRef.current = handler;
  });
  useEffect(() => realtime.on<T>(event, (payload) => handlerRef.current(payload)), [event]);
}

/** Joins the booking or ticket room while the screen is mounted. Pass null until the id is known. */
export function useWatch(kind: RoomKind, id: string | null | undefined): void {
  useEffect(() => (id ? realtime.watch(kind, id) : undefined), [kind, id]);
}

/** Reload screen data over REST: events sent while the socket was down are not replayed. */
export function useRealtimeReconnect(listener: () => void): void {
  const listenerRef = useRef(listener);
  useEffect(() => {
    listenerRef.current = listener;
  });
  useEffect(() => realtime.onReconnect(() => listenerRef.current()), []);
}

/** Replica holding the socket (`realtime.ready.servedBy`), null while disconnected. For dev builds. */
export function useRealtimeServedBy(): string | null {
  const [servedBy, setServedBy] = useState(realtime.servedBy);
  useEffect(() => {
    setServedBy(realtime.servedBy());
    return realtime.onServedByChange(setServedBy);
  }, []);
  return servedBy;
}
