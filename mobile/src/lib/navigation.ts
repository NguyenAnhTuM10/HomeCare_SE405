/**
 * Hai cách đi lại dùng chung của app. Màn trên thanh tab và màn con nằm ở hai tầng khác nhau, nên gọi thẳng
 * `router.dismissTo` hay `router.push` tới một tab dễ đứng im hoặc chồng thêm một thanh tab nữa.
 */
import { router, type Href } from 'expo-router';

/** Đi tới một màn trên thanh tab: đang ở màn con thì đóng hết màn con, đang ở tab khác thì chuyển tab. */
export function openTab(href: Href): void {
  if (router.canDismiss()) router.dismissTo(href);
  else router.navigate(href);
}

/** Về màn vừa rời; không có (mở từ liên kết hay thông báo) thì về `fallback`. */
export function goBackOr(fallback: Href): void {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
