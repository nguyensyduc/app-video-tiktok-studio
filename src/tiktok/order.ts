import type { TiktokAccount, TiktokProxy } from '../core';

/**
 * Tài khoản theo đúng thứ tự trên màn danh sách kênh (ChannelsScreen): từng nhóm proxy theo thứ tự đã kéo thả
 * (state.proxies), trong nhóm theo thứ tự thêm (state.accounts); cuối cùng nhóm không dùng proxy (hoặc proxy đã xoá).
 * "Làm mới tất cả" xếp hàng theo thứ tự này – kéo nhóm lên đầu thì nhóm đó được làm mới trước.
 */
export function displayOrder<A extends Pick<TiktokAccount, 'proxyId'>>(accounts: A[], proxies: Pick<TiktokProxy, 'id'>[]): A[] {
  const known = new Set(proxies.map((p) => p.id));
  return [
    ...proxies.flatMap((p) => accounts.filter((a) => a.proxyId === p.id)),
    ...accounts.filter((a) => !a.proxyId || !known.has(a.proxyId)),
  ];
}
