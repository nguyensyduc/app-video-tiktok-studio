import { Platform } from 'react-native';

/**
 * Script chạy BÊN TRONG WebView ẩn của TikTok Studio (StudioRefresher).
 *
 * Nguyên tắc: KHÔNG sửa gì của trang (không bọc fetch/XHR, không đổi prototype, không thêm biến vào window) để trang
 * và bộ chống bot của TikTok không thấy dấu vết app:
 *  - Kênh nhắn tin về app nằm trong một WKContentWorld riêng (prop isolatedBridgeEvent – bản vá react-native-webview):
 *    trang không có window.webkit / window.ReactNativeWebView. Script của app gửi bằng
 *    document.dispatchEvent(new CustomEvent(<tên ngẫu nhiên>, { detail: chuỗi })); world riêng nghe và chuyển về app.
 *  - watchScript chỉ QUAN SÁT (PerformanceObserver) xem trang đã gọi xong API nào.
 *  - captureScript gọi lại đúng các URL đó + lấy thêm lượt xem / các trang video bằng fetch của chính trang
 *    (cùng cookie, cùng chữ ký), rồi gửi body về app.
 * Các script chạy trong hàm ẩn danh, không để lại biến nào trên trang.
 */

/** API cần đọc (khớp với parsers.ts) */
const WANT = String.raw`/(m10n_center/(reward_analytics|reward_analytics_per_post|all_programs)|data/insight/?|tiktokstudio/api/web/user)$`;

/** Tên sự kiện ngẫu nhiên cho mỗi WebView (prop isolatedBridgeEvent, [A-Za-z0-9_-]{8,64}) */
export const newBridgeEvent = () =>
  `e${Array.from({ length: 20 }, () => Math.floor(Math.random() * 36).toString(36)).join('')}`;

/** Gửi chuỗi về app qua world riêng. Lấy sẵn dispatchEvent/CustomEvent lúc script chạy. */
const POST = (ev: string) => `var __f = document.dispatchEvent.bind(document), __C = window.CustomEvent;
  var post = function (s) { try { __f(new __C(${JSON.stringify(ev)}, { detail: s })); } catch (e) {} };`;

/**
 * Chèn khi trang tải xong (onLoadEnd): báo về app URL các API cần đọc mà trang đã gọi xong ('seen').
 * buffered: true → cả những request đã xong trước lúc chèn.
 */
export const watchScript = (ev: string) => `(function () {
  ${POST(ev)}
  var WANT = new RegExp(${JSON.stringify(WANT)});
  var seen = {};
  var report = function (list) {
    for (var i = 0; i < list.length; i++) {
      var n = list[i].name;
      if (seen[n]) continue;
      try { var u = new URL(n); if (u.hostname.slice(-10) !== 'tiktok.com' || !WANT.test(u.pathname)) continue; } catch (e) { continue; }
      seen[n] = 1;
      post(JSON.stringify({ type: 'seen', url: n }));
    }
  };
  try { new PerformanceObserver(function (l) { report(l.getEntries()); }).observe({ type: 'resource', buffered: true }); }
  catch (e) { report(performance.getEntriesByType('resource')); }
  post(JSON.stringify({ type: 'watching', href: location.href }));
})();
true;`;

const MAX_POST_PAGES = 10;
const POSTS_MAX_AGE_DAYS = 45;
const POST_PAGES_PARALLEL = 3;
const VIEW_DAYS = 31;

/**
 * Giống ENRICH_SCRIPT của bản desktop (main/tiktok/session.ts), thêm bước gọi lại `urls` (API trang đã gọi) vì app
 * không bọc fetch của trang để đọc lén response. Mọi body gửi về dạng 'resp', xong thì 'enrich'.
 */
export const captureScript = (ev: string, urls: string[]) => `(async () => {
  ${POST(ev)}
  // Gửi nguyên chuỗi JSON (không parse + stringify lại trong trang: body có thể tới vài MB)
  const send = (url, text) => {
    if (text && text.length <= 4000000 && /^\\s*\\{/.test(text)) post('{"type":"resp","url":' + JSON.stringify(url) + ',"body":' + text + '}');
  };
  const getText = async (url) => { const t = await (await fetch(url, { credentials: 'include' })).text(); send(url, t); return t; };
  const getJson = async (url) => JSON.parse(await getText(url));
  const urls = ${JSON.stringify(urls)};
  const again = Promise.all(urls.map((u) => getText(u).catch(() => null)));
  const insight = (async () => {
    const u = new URL('/aweme/v2/data/insight/', location.origin);
    u.searchParams.set('aid', '1988');
    u.searchParams.set('locale', 'en');
    u.searchParams.set('type_requests', JSON.stringify([{ insigh_type: 'vv_history', days: ${VIEW_DAYS}, end_days: 1 }]));
    return (await getJson(u.toString())).status_code === 0;
  })().catch(() => false);
  const posts = (async () => {
    const orig = urls.find((n) => n.includes('/m10n_center/reward_analytics_per_post'));
    if (!orig) return 0;
    const cutoff = Date.now() - ${POSTS_MAX_AGE_DAYS} * 864e5;
    const pageUrl = (page) => { const u = new URL(orig); u.searchParams.set('page', String(page)); return u.toString(); };
    let next = 2, loaded = 0;
    while (next <= ${MAX_POST_PAGES}) {
      const batch = [];
      for (let i = 0; i < ${POST_PAGES_PARALLEL} && next <= ${MAX_POST_PAGES}; i++) batch.push(next++);
      const results = await Promise.all(batch.map((p) => getJson(pageUrl(p)).catch(() => null)));
      let done = false;
      for (const j of results) {
        const list = (j && j.video_analytics_video_list) || [];
        if (!j || j.status_code !== 0 || !j.has_more || !list.length) done = true;
        else if (Math.min(...list.map((v) => v.publish_date_unix_time || Infinity)) * 1000 < cutoff) done = true;
        if (list.length) loaded++;
      }
      if (done) break;
    }
    return loaded;
  })().catch(() => 0);
  // Mọi link avatar trên trang (src, srcset). App chọn link khớp mã avatar của chính kênh (API user) – trang có thể
  // có avatar người khác (thông báo, bình luận…).
  const avatars = [];
  for (const i of document.querySelectorAll('img')) {
    const set = i.getAttribute('srcset') || '';
    for (const u of [i.currentSrc, i.getAttribute('src'), ...set.split(',').map((x) => x.trim().split(/\\s+/)[0])]) {
      if (u && /-avt-/.test(u) && /^https:/.test(u) && !avatars.includes(u) && avatars.length < 30) avatars.push(u);
    }
  }
  const avatar = avatars[0] || null;
  const [okInsight, postPages] = await Promise.all([insight, posts, again]);
  post(JSON.stringify({ type: 'enrich', result: { okInsight, postPages, avatar, avatars } }));
})();
true;`;

export const MONETIZATION = 'https://www.tiktok.com/tiktokstudio/monetization';

/**
 * Giống Safari trên iPhone bật "Yêu cầu trang web cho máy tính" – để TikTok trả bản Studio web thay vì trang
 * "mở app" của di động. Dùng cho MỌI WebView vào TikTok (đăng nhập + làm mới) để dấu vân tay giống nhau.
 *  - DESKTOP_MODE: chế độ desktop của WebKit → navigator.platform = "MacIntel" (khớp với UA Mac).
 *  - DESKTOP_UA: chuỗi UA đúng như Safari ở chế độ đó, phiên bản = bản iOS của máy. Phải tự đặt vì UA WebKit tự
 *    tạo thiếu đuôi "Version/… Safari/…" (dấu hiệu WebView nhúng), còn applicationNameForUserAgent lại bị nối
 *    sau "Mobile/15E148".
 */
export const DESKTOP_MODE = 'desktop' as const;
export const DESKTOP_UA = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${String(
  Platform.Version,
)} Safari/605.1.15`;

export const isLoginUrl = (url: string) => /\/(login|signup)(\/|\?|$)/.test(url);
