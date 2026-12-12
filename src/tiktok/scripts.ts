import { Platform } from 'react-native';

/**
 * Script chạy BÊN TRONG WebView của TikTok Studio.
 *
 * HOOK_SCRIPT được chèn trước khi trang chạy (injectedJavaScriptBeforeContentLoaded): bọc fetch/XHR để gửi
 * bản sao các response JSON cần thiết về app qua window.ReactNativeWebView.postMessage. App không tự gửi
 * request nào tới API của TikTok – chỉ đọc lại thứ trang Studio đã nhận (tương đương CDP ở bản desktop).
 *
 * ENRICH_SCRIPT dùng fetch của chính trang (cùng cookie/chữ ký) để lấy thêm thứ trang không tự tải:
 * lượt xem 31 ngày và các trang tiếp theo của danh sách video. Các response đó cũng đi qua HOOK_SCRIPT.
 */

/** API cần đọc (khớp với parsers.ts) */
const WANT = String.raw`/(m10n_center/(reward_analytics|reward_analytics_per_post|all_programs)|data/insight/?|tiktokstudio/api/web/user)$`;

/** Request theo dõi/báo lỗi của trang – giống BLOCKED_URLS ở bản desktop (main/tiktok/session.ts) */
const NOISE_HOST = String.raw`(^|\.)(mon[^.]*\.byteoversea\.com|mcs[^.]*\.tiktokw\.us|mcs[^.]*\.tiktokv\.com)$`;
const NOISE_PATH = String.raw`/web/report|/monitor_browser/`;

/**
 * Chỉ dùng cho WebView ẩn (chèn TRƯỚC HOOK_SCRIPT): bản desktop chặn ảnh/video/request theo dõi qua CDP để
 * trang tải nhanh; WKWebView không có CDP nên làm bằng JS trước khi trang chạy:
 *  - <img>/<video>/<source>: giữ link ở data-tt-src / data-tt-srcset thay vì src → không tải ảnh, video.
 *    Đọc lại .src vẫn ra link gốc (ENRICH_SCRIPT lấy avatar từ đó).
 *  - fetch / XHR / sendBeacon tới máy chủ theo dõi: trả "{}" ngay, không gửi đi.
 * Không có dòng "true;" ở cuối vì luôn được nối trước HOOK_SCRIPT.
 */
export const LITE_SCRIPT = `(function () {
  if (window.__ttLite) return;
  window.__ttLite = true;
  var NOISE_HOST = new RegExp(${JSON.stringify(NOISE_HOST)});
  var NOISE_PATH = new RegExp(${JSON.stringify(NOISE_PATH)});
  var noise = function (url) {
    try { var u = new URL(url, location.href); return NOISE_HOST.test(u.hostname) || NOISE_PATH.test(u.pathname); }
    catch (e) { return false; }
  };

  var setAttr = Element.prototype.setAttribute;
  var getAttr = Element.prototype.getAttribute;
  var MEDIA = [window.HTMLImageElement, window.HTMLSourceElement, window.HTMLMediaElement].filter(Boolean);
  var isMedia = function (el) { for (var i = 0; i < MEDIA.length; i++) if (el instanceof MEDIA[i]) return true; return false; };
  Element.prototype.setAttribute = function (name, value) {
    var n = String(name).toLowerCase();
    if ((n === 'src' || n === 'srcset') && isMedia(this)) return setAttr.call(this, 'data-tt-' + n, value);
    return setAttr.apply(this, arguments);
  };
  MEDIA.forEach(function (C) {
    ['src', 'srcset'].forEach(function (p) {
      var d = Object.getOwnPropertyDescriptor(C.prototype, p);
      if (!d || !d.get || !d.set || !d.configurable) return;
      Object.defineProperty(C.prototype, p, {
        configurable: true,
        enumerable: d.enumerable,
        get: function () { var v = getAttr.call(this, 'data-tt-' + p); return v != null ? v : d.get.call(this); },
        set: function (v) { setAttr.call(this, 'data-tt-' + p, v); },
      });
    });
  });

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input) {
      var url = typeof input === 'string' ? input : (input && input.url) || String(input || '');
      if (noise(url)) return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
      return origFetch.apply(this, arguments);
    };
  }
  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url) {
    if (noise(url)) { arguments[0] = 'GET'; arguments[1] = 'data:application/json,%7B%7D'; }
    return open.apply(this, arguments);
  };
  if (navigator.sendBeacon) {
    var beacon = navigator.sendBeacon;
    navigator.sendBeacon = function (url) { return noise(url) ? true : beacon.apply(navigator, arguments); };
  }
})();
`;

export const HOOK_SCRIPT = `(function () {
  if (window.__ttHook) return;
  window.__ttHook = true;
  window.__ttPending = 0;
  var WANT = new RegExp(${JSON.stringify(WANT)});
  var post = function (msg) { try { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {} };
  var want = function (url) {
    try { var u = new URL(url, location.href); return u.hostname.slice(-10) === 'tiktok.com' && WANT.test(u.pathname) ? u.href : null; }
    catch (e) { return null; }
  };
  // Gửi nguyên chuỗi JSON (không parse + stringify lại trong trang: body có thể tới vài MB, chặn luồng chính của trang)
  var send = function (url, text) {
    if (!text || text.length > 4000000 || !/^\\s*\\{/.test(text)) return;
    try { window.ReactNativeWebView.postMessage('{"type":"resp","url":' + JSON.stringify(url) + ',"body":' + text + '}'); } catch (e) {}
  };
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var p = origFetch.apply(this, arguments);
      var abs = want(url);
      if (abs) {
        // __ttPending: ENRICH_SCRIPT chờ về 0 rồi mới báo xong → app không phải chờ cố định
        window.__ttPending++;
        p.then(function (res) { return res.clone().text().then(function (t) { send(abs, t); }); })
          .catch(function () {})
          .then(function () { window.__ttPending--; });
      }
      return p;
    };
  }
  var open = XMLHttpRequest.prototype.open;
  var sendXhr = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) { this.__ttUrl = url; return open.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    var x = this;
    var abs = want(x.__ttUrl || '');
    if (abs) x.addEventListener('load', function () {
      try {
        if (x.responseType === '' || x.responseType === 'text') send(abs, x.responseText);
        else if (x.responseType === 'json') send(abs, JSON.stringify(x.response));
      } catch (e) {}
    });
    return sendXhr.apply(this, arguments);
  };
  post({ type: 'hooked', href: location.href });
})();
true;`;

const MAX_POST_PAGES = 10;
const POSTS_MAX_AGE_DAYS = 45;
const POST_PAGES_PARALLEL = 3;
const VIEW_DAYS = 31;

/** Giống ENRICH_SCRIPT của bản desktop (main/tiktok/session.ts), kết quả gửi về qua postMessage */
export const ENRICH_SCRIPT = `(async () => {
  const getJson = async (url) => (await fetch(url, { credentials: 'include' })).json();
  const insight = (async () => {
    const u = new URL('/aweme/v2/data/insight/', location.origin);
    u.searchParams.set('aid', '1988');
    u.searchParams.set('locale', 'en');
    u.searchParams.set('type_requests', JSON.stringify([{ insigh_type: 'vv_history', days: ${VIEW_DAYS}, end_days: 1 }]));
    return (await getJson(u.toString())).status_code === 0;
  })().catch(() => false);
  const posts = (async () => {
    const orig = performance.getEntriesByType('resource').map((e) => e.name)
      .find((n) => n.includes('/m10n_center/reward_analytics_per_post'));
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
  // Mọi link avatar trên trang (src, srcset; ảnh bị LITE_SCRIPT chặn thì link nằm ở data-tt-*). App chọn link khớp mã
  // avatar của chính kênh (API user) – trang có thể có avatar người khác (thông báo, bình luận…).
  const avatars = [];
  for (const i of document.querySelectorAll('img')) {
    const set = i.getAttribute('data-tt-srcset') || i.getAttribute('srcset') || '';
    for (const u of [i.currentSrc, i.getAttribute('data-tt-src'), i.getAttribute('src'), ...set.split(',').map((x) => x.trim().split(/\\s+/)[0])]) {
      if (u && /-avt-/.test(u) && /^https:/.test(u) && !avatars.includes(u) && avatars.length < 30) avatars.push(u);
    }
  }
  const avatar = avatars[0] || null;
  const [okInsight, postPages] = await Promise.all([insight, posts]);
  // Đợi HOOK_SCRIPT gửi xong các response vừa tải (tối đa 3s)
  const t0 = Date.now();
  while ((window.__ttPending || 0) > 0 && Date.now() - t0 < 3000) await new Promise((r) => setTimeout(r, 50));
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'enrich', result: { okInsight, postPages, avatar, avatars } }));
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
