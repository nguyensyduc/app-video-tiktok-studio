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

/** Trang phân tích của một video trong TikTok Studio (videoId: chuỗi số, VideoStatSchema) */
export const videoAnalyticsUrl = (videoId: string) => `https://www.tiktok.com/tiktokstudio/analytics/${videoId}`;

/**
 * Chèn vào trang phân tích video (VideoInsightFetcher – khi chưa gọi thẳng được, xem insight.ts) lúc trang tải xong.
 * Như watchScript, chỉ QUAN SÁT: chờ trang tự gọi insight của đúng video này, rồi gọi lại URL đó MỘT lần bằng fetch của
 * trang (cùng cookie, cùng tham số chung) nhưng xin đủ `types`, gửi body + URL gốc về app ('insight') – app giữ tham số
 * chung để lần sau gọi thẳng.
 */
export const insightWatchScript = (ev: string, videoId: string, types: readonly string[]) => `(function () {
  ${POST(ev)}
  var vid = ${JSON.stringify(videoId)};
  var types = ${JSON.stringify(types)};
  var done = false;
  var isVideoInsight = function (name) {
    try {
      var u = new URL(name);
      if (u.hostname.slice(-10) !== 'tiktok.com' || u.pathname.indexOf('/data/insight') < 0) return false;
      var reqs = JSON.parse(u.searchParams.get('type_requests') || '[]');
      return Array.isArray(reqs) && reqs.some(function (r) { return r && String(r.aweme_id) === vid; });
    } catch (e) { return false; }
  };
  var check = function (list) {
    for (var i = 0; i < list.length && !done; i++) {
      if (!isVideoInsight(list[i].name)) continue;
      done = true;
      var orig = list[i].name;
      var u = new URL(orig);
      u.searchParams.set('type_requests', JSON.stringify(types.map(function (t) { return { insigh_type: t, aweme_id: vid }; })));
      setTimeout(function () {
        fetch(u.toString(), { credentials: 'include' }).then(function (r) { return r.text(); })
          .then(function (t) { post(JSON.stringify({ type: 'insight', url: orig, body: t.slice(0, 1500000) })); })
          .catch(function (e) { post(JSON.stringify({ type: 'insightError', message: String(e).slice(0, 200) })); });
      }, 300 + Math.random() * 600);
    }
  };
  try { new PerformanceObserver(function (l) { check(l.getEntries()); }).observe({ type: 'resource', buffered: true }); }
  catch (e) { check(performance.getEntriesByType('resource')); }
})();
true;`;

/** 10 video/trang. Đủ cho tháng này + tháng trước với kênh đăng ~4 video/ngày. */
export const MAX_POST_PAGES = 15;
export const VIEW_DAYS = 31;

/**
 * Giống ENRICH_SCRIPT của bản desktop (main/tiktok/session.ts), thêm bước gọi lại `urls` (API trang đã gọi) vì app
 * không bọc fetch của trang để đọc lén response. Mọi body gửi về dạng 'resp', xong thì 'enrich'.
 * Nhịp gọi cố giống người dùng: không dồn request cùng lúc, trang video tải lần lượt có giãn cách ngẫu nhiên,
 * locale/aid lấy từ chính request của trang. insightUrl: URL lượt xem trang đã gọi (nếu có) – dùng làm mẫu.
 * postsSince (ms): đọc danh sách video tới video đăng trước mốc này thì dừng (refetch.ts). Báo postsDone: đã tới
 * mốc hoặc hết video (không phải dừng vì lỗi / đủ số trang tối đa).
 * latest: POST danh sách bài đăng (tab Bài đăng – video mới chỉ vào reward_analytics_per_post sau 1–2 ngày, video không
 * có trong Creator Rewards vẫn hiện), từng trang (cursor) lùi tới postsSince, tối đa MAX_POST_PAGES trang, kèm header
 * tt-csrf-token như trang, token đọc từ API user (userUrl, URL trang đã gọi). body: body trang đầu. null: không gọi.
 */
export const captureScript = (
  ev: string,
  urls: string[],
  insightUrl: string | undefined,
  postsSince: number,
  latest: { url: string; body: string; userUrl: string | undefined } | null = null,
) => `(async () => {
  ${POST(ev)}
  // Gửi nguyên chuỗi JSON (không parse + stringify lại trong trang: body có thể tới vài MB)
  const send = (url, text) => {
    if (text && text.length <= 4000000 && /^\\s*\\{/.test(text)) post('{"type":"resp","url":' + JSON.stringify(url) + ',"body":' + text + '}');
  };
  const sleep = (a, b) => new Promise((r) => setTimeout(r, a + Math.random() * (b - a)));
  const getText = async (url) => { const t = await (await fetch(url, { credentials: 'include' })).text(); send(url, t); return t; };
  // Mỗi URL gọi một lần trong lần đọc này (API user: vừa gọi lại ở bước 1, vừa lấy token ở bước 4)
  const once = new Map();
  const getTextOnce = (url) => { if (!once.has(url)) once.set(url, getText(url)); return once.get(url); };
  const getJson = async (url) => JSON.parse(await getText(url));
  const urls = ${JSON.stringify(urls)};
  const insightUrl = ${JSON.stringify(insightUrl ?? null)};
  // Tham số chung lấy từ request của chính trang (ngôn ngữ giao diện của tài khoản), thiếu mới dùng mặc định
  const param = (k) => {
    for (const u of urls) { try { const v = new URL(u).searchParams.get(k); if (v) return v; } catch (e) {} }
    return null;
  };
  const locale = param('locale') || document.documentElement.lang || 'en';
  const aid = param('aid') || '1988';

  // 1. Gọi lại các API trang đã gọi – lệch nhau ngẫu nhiên thay vì cùng một lúc
  let delay = 0;
  const again = Promise.all(urls.map((u) => { delay += 120 + Math.random() * 380; const d = delay; return sleep(d, d).then(() => getTextOnce(u)).catch(() => null); }));

  // 2. Lượt xem đủ ${VIEW_DAYS} ngày (trang chỉ tải 16 ngày)
  const insight = (async () => {
    await sleep(300, 900);
    const u = new URL(insightUrl || '/aweme/v2/data/insight/', location.origin);
    if (!insightUrl) { u.searchParams.set('aid', aid); u.searchParams.set('locale', locale); }
    u.searchParams.set('type_requests', JSON.stringify([{ insigh_type: 'vv_history', days: ${VIEW_DAYS}, end_days: 1 }]));
    return (await getJson(u.toString())).status_code === 0;
  })().catch(() => false);

  // 3. Các trang tiếp theo của danh sách video: lần lượt từng trang, nghỉ ngẫu nhiên giữa các trang (như người bấm)
  const posts = (async () => {
    const orig = urls.find((n) => n.includes('/m10n_center/reward_analytics_per_post'));
    if (!orig) return { loaded: 0, done: false };
    const cutoff = ${Math.round(postsSince)};
    const pageUrl = (page) => { const u = new URL(orig); u.searchParams.set('page', String(page)); return u.toString(); };
    let loaded = 0;
    // Trang đánh số từ 1 (page=0 và page=1 cùng là 10 video đầu, trang đã tự tải) → bắt đầu ngay từ trang 2, không
    // chờ bước 1 gọi lại trang đầu (chờ thì chậm thêm ~1s).
    for (let page = 2; page <= ${MAX_POST_PAGES}; page++) {
      await sleep(400, 1200);
      const j = await getJson(pageUrl(page)).catch(() => null);
      const list = (j && j.video_analytics_video_list) || [];
      if (list.length) loaded++;
      if (!j || j.status_code !== 0) return { loaded, done: false };
      if (!j.has_more || !list.length) return { loaded, done: true };
      if (Math.min(...list.map((v) => v.publish_date_unix_time || Infinity)) * 1000 < cutoff) return { loaded, done: true };
    }
    return { loaded, done: false };
  })().catch(() => ({ loaded: 0, done: false }));

  // 4. Danh sách bài đăng (như tab Bài đăng của Studio): POST body JSON, header tt-csrf-token lấy từ API user; các
  // trang sau theo cursor của trang trước, nghỉ ngẫu nhiên giữa các trang, dừng khi tới video đăng trước postsSince
  const latest = ${JSON.stringify(latest)};
  const latestPosts = (async () => {
    if (!latest) return { ok: false, info: 'không gọi' };
    await sleep(500, 1400);
    let csrf = '';
    if (latest.userUrl) {
      try { const u = JSON.parse(await getTextOnce(latest.userUrl)); if (u && typeof u['tt-csrf-token'] === 'string') csrf = u['tt-csrf-token']; } catch (e) {}
    }
    const headers = { 'Content-Type': 'application/json' };
    if (csrf) headers['tt-csrf-token'] = csrf;
    const cutoff = ${Math.round(postsSince)};
    const first = JSON.parse(latest.body);
    let cursor = 0, ok = false, info = '';
    for (let page = 1; page <= ${MAX_POST_PAGES}; page++) {
      if (page > 1) await sleep(400, 1200);
      const r = await fetch(latest.url, { method: 'POST', credentials: 'include', headers, body: JSON.stringify({ ...first, cursor }) });
      const t = await r.text();
      send(latest.url, t);
      if (page === 1) { ok = /"item_list"\\s*:\\s*\\[/.test(t); info = 'HTTP ' + r.status + ', token ' + (csrf ? 'có' : 'không') + ', ' + t.slice(0, 300); }
      let j = null;
      try { j = JSON.parse(t); } catch (e) {}
      const list = (j && Array.isArray(j.item_list) && j.item_list) || [];
      const next = j ? Number(j.cursor) : NaN;
      if (!j || j.status_code !== 0 || !j.has_more || !list.length || !(next > 0)) break;
      const times = list.map((v) => Number(v && (v.post_time || v.create_time))).filter((x) => x > 0);
      if (times.length && Math.min(...times) * 1000 < cutoff) break;
      cursor = next;
      info += ' · trang ' + (page + 1);
    }
    return { ok, info };
  })().catch((e) => ({ ok: false, info: String(e).slice(0, 200) }));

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
  const [okInsight, postsRes, , latestRes] = await Promise.all([insight, posts, again, latestPosts]);
  post(JSON.stringify({ type: 'enrich', result: { okInsight, postPages: postsRes.loaded, postsDone: postsRes.done, okLatest: latestRes.ok, latestInfo: latestRes.info, avatar, avatars } }));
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
