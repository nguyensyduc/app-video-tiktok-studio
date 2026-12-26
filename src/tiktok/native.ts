import { NativeModules } from 'react-native';

/**
 * Kho dữ liệu WebView riêng cho từng tài khoản (ios/TiktokRewards/TTDataStore.m + prop dataStoreIdentifier
 * trong patches/react-native-webview+*.patch). Giống session.fromPartition(`persist:tiktok-${id}`) ở bản desktop:
 * cookie đăng nhập do iOS giữ, app không đọc hay lưu cookie.
 */
type NativeDataStore = {
  supported?: boolean;
  appVersion?: string;
  buildNumber?: string;
  getConstants?: () => { supported?: boolean; appVersion?: string; buildNumber?: string };
  hasSession(uuid: string): Promise<boolean>;
  remove(uuid: string): Promise<boolean>;
  applyProxy(uuid: string, config: NativeProxyConfig | null): Promise<boolean>;
  setProxyPassword(proxyId: string, password: string): Promise<boolean>;
  copyText?(text: string): Promise<boolean>;
  getStudioParams?(accountId: string): Promise<string | null>;
  setStudioParams?(accountId: string, json: string | null): Promise<boolean>;
  studioGet?(
    url: string,
    uuid: string,
    userAgent: string,
    referer: string,
    requireProxy: boolean,
  ): Promise<{ status: number; body: string }>;
  studioPost?(
    url: string,
    body: string,
    csrf: string,
    uuid: string,
    userAgent: string,
    referer: string,
    requireProxy: boolean,
  ): Promise<{ status: number; body: string }>;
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

const constants = N?.getConstants?.() ?? N;

/**
 * Version của bản cài, như Cài đặt iOS hiện: "1.0.1 (1)" (MARKETING_VERSION + CURRENT_PROJECT_VERSION trong Xcode).
 * Rỗng: bản native cũ chưa có hằng số này (build lại bằng Xcode).
 */
export const appVersionLabel = constants?.appVersion
  ? `${constants.appVersion}${constants.buildNumber ? ` (${constants.buildNumber})` : ''}`
  : '';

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

/** Tham số Studio đã lưu trong Keychain của tài khoản (chuỗi JSON, studioCache.ts). null: chưa có / bản app cũ. */
export async function getStudioParams(accountId: string): Promise<string | null> {
  try {
    const v = await N?.getStudioParams?.(accountId);
    return typeof v === 'string' ? v : null;
  } catch {
    return null;
  }
}

/** Lưu (json) hoặc xoá (null) tham số Studio của tài khoản trong Keychain. Lỗi thì bỏ qua – lần sau mở trang lấy lại. */
export async function setStudioParams(accountId: string, json: string | null): Promise<void> {
  try {
    await N?.setStudioParams?.(accountId, json);
  } catch {}
}

/**
 * Chép chữ (link video) vào bộ nhớ tạm, như nút chép link của bản desktop. KHÔNG dùng Share của React Native cho link:
 * bảng chia sẻ của iOS tự tải trang của link để làm ảnh xem trước, bằng IP thật (đã đo, kể cả khi link nằm trong chữ).
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    return (await N?.copyText?.(text)) === true;
  } catch {
    return false;
  }
}

/**
 * GET API số liệu của TikTok Studio bằng cookie của tài khoản, qua proxy của kho (native TTDataStore.studioGet –
 * không dùng fetch của JS: không qua proxy, lộ UA của app). Native chỉ cho các API đọc số liệu trong danh sách của nó
 * (insight, user, reward_analytics, reward_analytics_per_post, all_programs). requireProxy: tài khoản có proxy → kho
 * chưa gắn thì native từ chối (mã lỗi "proxy"). Ném lỗi khi native không có hàm này (bản cũ) hoặc lỗi mạng.
 */
export async function studioGet(
  storeId: string,
  url: string,
  userAgent: string,
  referer: string,
  requireProxy: boolean,
): Promise<{ status: number; body: string }> {
  if (!N?.studioGet) throw new Error('Bản app chưa hỗ trợ gọi thẳng');
  return N.studioGet(url, storeId, userAgent, referer, requireProxy);
}

/**
 * POST body JSON tới API danh sách bài đăng của TikTok Studio (tab Bài đăng – /tiktok/creator/manage/item_list/v1/),
 * như studioGet: cookie của tài khoản, qua proxy của kho, native chỉ cho đúng đường dẫn đó. csrf: tt-csrf-token trang
 * lấy từ API user ('' – không gửi).
 */
export async function studioPost(
  storeId: string,
  url: string,
  body: string,
  csrf: string,
  userAgent: string,
  referer: string,
  requireProxy: boolean,
): Promise<{ status: number; body: string }> {
  if (!N?.studioPost) throw new Error('Bản app chưa hỗ trợ gọi thẳng danh sách bài đăng');
  return N.studioPost(url, body, csrf, storeId, userAgent, referer, requireProxy);
}
