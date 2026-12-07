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

export const HOOK_SCRIPT = `(function () {
  if (window.__ttHook) return;
  window.__ttHook = true;
  var WANT = new RegExp(${JSON.stringify(WANT)});
  var post = function (msg) { try { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {} };
  var want = function (url) {
    try { var u = new URL(url, location.href); return u.hostname.slice(-10) === 'tiktok.com' && WANT.test(u.pathname) ? u.href : null; }
    catch (e) { return null; }
  };
  var send = function (url, text) {
    if (!text || text.length > 4000000) return;
    try { post({ type: 'resp', url: url, body: JSON.parse(text) }); } catch (e) {}
  };
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var p = origFetch.apply(this, arguments);
      var abs = want(url);
      if (abs) p.then(function (res) { res.clone().text().then(function (t) { send(abs, t); }, function () {}); }, function () {});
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
  const avatar = [...document.querySelectorAll('img')].map((i) => i.currentSrc || i.src).find((s) => /-avt-/.test(s)) || null;
  const [okInsight, postPages] = await Promise.all([insight, posts]);
  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'enrich', result: { okInsight, postPages, avatar } }));
})();
true;`;

export const MONETIZATION = 'https://www.tiktok.com/tiktokstudio/monetization';

/**
 * UA Safari trên Mac – để TikTok trả bản Studio web thay vì trang "mở app" của di động.
 * Dùng Safari (WebKit) cho khớp với engine thật của WKWebView.
 */
export const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15';

export const isLoginUrl = (url: string) => /\/(login|signup)(\/|\?|$)/.test(url);
