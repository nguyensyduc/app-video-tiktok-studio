import { NativeModules } from 'react-native';

/**
 * Kho dữ liệu WebView riêng cho từng tài khoản (ios/TiktokRewards/TTDataStore.m + prop dataStoreIdentifier
 * trong patches/react-native-webview+*.patch). Giống session.fromPartition(`persist:tiktok-${id}`) ở bản desktop:
 * cookie đăng nhập do iOS giữ, app không đọc hay lưu cookie.
 */
type NativeDataStore = {
  supported?: boolean;
  getConstants?: () => { supported?: boolean };
  hasSession(uuid: string): Promise<boolean>;
  remove(uuid: string): Promise<boolean>;
  applyProxy(uuid: string, config: NativeProxyConfig | null): Promise<boolean>;
  setProxyPassword(proxyId: string, password: string): Promise<boolean>;
};

/** Cấu hình gửi sang native. Thiếu password → native đọc Keychain theo proxyId. */
export type NativeProxyConfig = {
  type: 'http' | 'socks5';
  host: string;
  port: number;
  username?: string;
  password?: string;
  proxyId?: string;
};

const N: NativeDataStore | undefined = NativeModules.TTDataStore;

/** iOS 17+: mỗi tài khoản một kho cookie riêng → dùng được nhiều tài khoản */
export const multiAccountSupported = !!(N?.getConstants?.().supported ?? N?.supported);

/** Mã tài khoản 12 ký tự hex → UUID cố định cho WKWebsiteDataStore */
export const storeIdOf = (accountId: string) => `00000000-0000-4000-8000-${accountId}`;

/** Kho tạm để "Phát hiện proxy" (mỗi proxy một kho, xoá ngay sau khi kiểm tra) */
export const probeStoreIdOf = (proxyId: string) => `00000000-0000-4000-9000-${proxyId}`;

/**
 * Gắn proxy cho kho WebView (null → mạng trực tiếp). Phải xong TRƯỚC khi mở WebView của kho.
 * Lỗi thì ném lỗi – người gọi KHÔNG được mở WebView (tránh lộ IP thật khi proxy hỏng).
 */
export async function applyProxy(storeId: string, config: NativeProxyConfig | null): Promise<void> {
  if (!N?.applyProxy) {
    if (config) throw new Error('Thiếu module proxy – cần cài lại bản app mới');
    return;
  }
  if (!config && !multiAccountSupported) return;
  await N.applyProxy(storeId, config);
}

/** Lưu mật khẩu proxy vào Keychain (rỗng → xoá) */
export async function setProxyPassword(proxyId: string, password: string): Promise<void> {
  if (!N?.setProxyPassword) throw new Error('Thiếu module proxy – cần cài lại bản app mới');
  await N.setProxyPassword(proxyId, password);
}

/** Kho của tài khoản có cookie sessionid còn hạn (giống isLoggedIn ở bản desktop) */
export async function hasSession(accountId: string): Promise<boolean> {
  if (!N) return true; // thiếu module native → để WebView tự phát hiện trang đăng nhập
  try {
    return await N.hasSession(storeIdOf(accountId));
  } catch {
    return true;
  }
}

/** Xoá kho tạm của lần "Phát hiện proxy" */
export async function removeProbeStore(proxyId: string): Promise<void> {
  try {
    await N?.remove(probeStoreIdOf(proxyId));
  } catch {
    // Kho tạm còn lại chỉ chứa trang xem IP
  }
}

/** Xoá cookie + dữ liệu của tài khoản. WebView của tài khoản phải đã đóng. */
export async function removeStore(accountId: string): Promise<void> {
  try {
    await N?.remove(storeIdOf(accountId));
  } catch {
    // Kho không xoá được thì chỉ còn lại dữ liệu trình duyệt, không ảnh hưởng tài khoản khác
  }
}
