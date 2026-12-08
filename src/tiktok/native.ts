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
};

const N: NativeDataStore | undefined = NativeModules.TTDataStore;

/** iOS 17+: mỗi tài khoản một kho cookie riêng → dùng được nhiều tài khoản */
export const multiAccountSupported = !!(N?.getConstants?.().supported ?? N?.supported);

/** Mã tài khoản 12 ký tự hex → UUID cố định cho WKWebsiteDataStore */
export const storeIdOf = (accountId: string) => `00000000-0000-4000-8000-${accountId}`;

/** Kho của tài khoản có cookie sessionid còn hạn (giống isLoggedIn ở bản desktop) */
export async function hasSession(accountId: string): Promise<boolean> {
  if (!N) return true; // thiếu module native → để WebView tự phát hiện trang đăng nhập
  try {
    return await N.hasSession(storeIdOf(accountId));
  } catch {
    return true;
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
