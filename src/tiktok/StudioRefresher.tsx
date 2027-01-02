import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { WebViewErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import { parseStudioResponses, type CapturedResponse, type ParsedStudio } from '../core';
import { insightParamsOf, type InsightParams } from './insight';
import { refetchAll, type RefetchPlan } from './refetch';
import { DESKTOP_MODE, DESKTOP_UA, MONETIZATION, captureScript, isLoginUrl, newBridgeEvent, watchScript } from './scripts';
import { POSTS_LIST_BODY, postsListUrl, studioTemplatesOf } from './studioDirect';

/** timeline: mốc thời gian từng bước, vd. "trang 0.4s · doanh thu 3.1s · …" – để biết đang chậm ở đâu */
export type RefreshResult =
  | {
      kind: 'ok';
      parsed: ParsedStudio;
      responses: number;
      avatarUrls: string[];
      /** Danh sách video đã đọc tới mốc postsSince của refetch (hoặc hết video) */
      postsDone: boolean;
      /** Tham số chung trang đã gửi kèm request – để gọi thẳng insight màn chi tiết video (insight.ts, chỉ giữ trong bộ nhớ) */
      insightParams: InsightParams | null;
      /** URL các API trang đã gọi – mẫu để lần sau làm mới bằng cách gọi thẳng (studioDirect.ts, chỉ giữ trong bộ nhớ) */
      studioUrls: string[];
      ms: number;
      timeline: string;
    }
  | { kind: 'expired'; ms: number }
  | { kind: 'error'; message: string; ms: number; timeline: string };

const TOTAL_TIMEOUT_MS = 60_000;
/** Chờ trang gọi doanh thu + trang đầu danh sách video tối đa bấy nhiêu rồi làm tiếp với những gì đã có */
const MAIN_APIS_TIMEOUT_MS = 25_000;
const PROGRAMS_GRACE_MS = 3_000;
const CAPTURE_TIMEOUT_MS = 35_000;

const pathEnds = (url: string, suffix: string) => {
  try {
    return new URL(url).pathname.endsWith(suffix);
  } catch {
    return false;
  }
};

const ok = (r: CapturedResponse, suffix: string) =>
  pathEnds(r.url, suffix) && (r.body as { status_code?: unknown } | null)?.status_code === 0;

/**
 * WebView ẩn: mở trang Monetization của TikTok Studio, theo dõi (không sửa trang) xem trang đã gọi xong API nào,
 * rồi gọi lại các API đó + lấy thêm lượt xem / danh sách video bằng fetch của chính trang, parse bằng đúng parser
 * của bản desktop. Gọi onDone đúng một lần rồi có thể unmount. Xem scripts.ts.
 */
export function StudioRefresher({
  dataStoreId,
  refetch: refetchProp,
  paramsOnly = false,
  onDone,
  onStep,
}: {
  /** UUID kho dữ liệu WebView của tài khoản (native.ts storeIdOf) */
  dataStoreId: string;
  /** Có gọi lại API thông tin kênh / trạng thái chương trình lần này không, đọc video lùi tới đâu (refetch.ts) */
  refetch?: RefetchPlan;
  /**
   * Chỉ mở trang để TikTok làm mới cookie và lấy lại tham số + mẫu URL (store.ts keep), không gọi lại API nào: xong khi
   * trang đã tự gọi đủ API. Kết quả 'ok' có parsed rỗng.
   */
  paramsOnly?: boolean;
  onDone: (r: RefreshResult) => void;
  onStep?: (s: string) => void;
}) {
  const refetch = useRef(refetchProp ?? refetchAll()).current;
  const web = useRef<React.ElementRef<typeof WebView>>(null);
  /** Tên sự kiện của kênh nhắn tin (world riêng) – ngẫu nhiên cho mỗi lần làm mới */
  const ev = useRef(newBridgeEvent()).current;
  /** URL các API cần đọc mà trang đã gọi xong (PerformanceObserver) */
  const seen = useRef<string[]>([]);
  const responses = useRef<CapturedResponse[]>([]);
  const started = useRef(Date.now());
  const finished = useRef(false);
  const captured = useRef(false);
  const avatarUrls = useRef<string[]>([]);
  const postsDone = useRef(false);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const marks = useRef<[string, number][]>([]);

  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));
  const finish = (r: RefreshResult) => {
    if (finished.current) return;
    finished.current = true;
    timers.current.forEach(clearTimeout);
    if (__DEV__) console.log(`[StudioRefresher] ${r.kind} ${r.ms}ms`, 'timeline' in r ? r.timeline : '');
    onDone(r);
  };
  const ms = () => Date.now() - started.current;
  const mark = (label: string) => {
    if (!marks.current.some(([l]) => l === label)) marks.current.push([label, ms()]);
  };
  const timeline = () => marks.current.map(([l, t]) => `${l} ${(t / 1000).toFixed(1)}s`).join(' · ');

  const saw = (suffix: string) => seen.current.some((u) => pathEnds(u, suffix));
  const has = (suffix: string) => responses.current.some((r) => ok(r, suffix));

  /**
   * Gọi lại các API trang đã gọi (mỗi API lấy URL mới nhất; lượt xem thì tự lấy đủ 31 ngày; user / all_programs chỉ
   * khi `refetch` cần) + đọc thêm
   */
  const runCapture = () => {
    if (captured.current || finished.current) return;
    captured.current = true;
    if (paramsOnly) {
      finishOk({ daily: [] });
      return;
    }
    mark('đọc');
    onStep?.('Đang đọc doanh thu, lượt xem và danh sách video…');
    const latest = new Map<string, string>();
    let insightUrl: string | undefined;
    let userUrl: string | undefined;
    for (const u of seen.current) {
      const path = new URL(u).pathname;
      if (path.endsWith('/tiktokstudio/api/web/user')) userUrl = u;
      if (/\/data\/insight\/?$/.test(path)) insightUrl = u;
      else if (!refetch.user && path.endsWith('/tiktokstudio/api/web/user')) continue;
      else if (!refetch.programs && path.endsWith('/m10n_center/all_programs')) continue;
      else latest.set(path, u);
    }
    // Bài đăng mới nhất: tham số chung như API doanh thu của trang (studioDirect.ts postsListUrl)
    const listUrl = postsListUrl(studioTemplatesOf(seen.current));
    const posts = listUrl ? { url: listUrl, body: POSTS_LIST_BODY, userUrl } : null;
    web.current?.injectJavaScript(captureScript(ev, [...latest.values()], insightUrl, refetch.postsSince, posts));
    // Phòng khi script lỗi và không gửi 'enrich' về (tối đa 9 trang video lần lượt, mỗi trang ~1–2s)
    later(() => complete(), CAPTURE_TIMEOUT_MS);
  };

  const complete = () => {
    if (finished.current) return;
    if (!has('/m10n_center/reward_analytics')) {
      finish({ kind: 'error', message: 'Không đọc được doanh thu từ TikTok Studio', ms: ms(), timeline: timeline() });
      return;
    }
    mark('xong');
    finishOk(parseStudioResponses(responses.current));
  };

  const finishOk = (parsed: ParsedStudio) =>
    finish({
      kind: 'ok',
      parsed,
      responses: responses.current.length,
      avatarUrls: avatarUrls.current,
      postsDone: postsDone.current,
      insightParams: insightParamsOf(seen.current),
      studioUrls: [...seen.current],
      ms: ms(),
      timeline: timeline(),
    });

  const maybeCapture = () => {
    if (captured.current) return;
    if (saw('/m10n_center/reward_analytics') && saw('/m10n_center/reward_analytics_per_post')) {
      // Trạng thái chương trình thường về cùng lúc – chờ thêm chút nếu chưa có (lần này cần đọc)
      // Chỉ lấy mẫu URL: cần đủ cả API user, thiếu thì lần sau cần thông tin kênh sẽ không gọi thẳng được
      if (paramsOnly && !saw('/tiktokstudio/api/web/user')) later(runCapture, PROGRAMS_GRACE_MS);
      else if (!refetch.programs || saw('/m10n_center/all_programs')) runCapture();
      else later(runCapture, PROGRAMS_GRACE_MS);
    }
  };

  useEffect(() => {
    onStep?.('Đang mở trang Monetization…');
    later(() => {
      // Tài khoản không có danh sách video → làm tiếp với doanh thu nếu trang đã gọi
      if (!captured.current && saw('/m10n_center/reward_analytics')) runCapture();
    }, MAIN_APIS_TIMEOUT_MS);
    later(() => complete(), TOTAL_TIMEOUT_MS);
    const pending = timers.current; // cùng một mảng suốt vòng đời component
    return () => pending.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: { type?: string; url?: string; body?: unknown; result?: { avatar?: unknown; avatars?: unknown; postsDone?: unknown } };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'watching') {
      mark('theo dõi');
    } else if (msg.type === 'seen' && typeof msg.url === 'string') {
      if (!seen.current.includes(msg.url)) seen.current.push(msg.url);
      for (const [suffix, label] of MILESTONES) if (pathEnds(msg.url, suffix)) mark(label);
      maybeCapture();
    } else if (msg.type === 'resp' && typeof msg.url === 'string') {
      responses.current.push({ url: msg.url, body: msg.body });
    } else if (msg.type === 'enrich') {
      mark('đọc xong');
      const res = msg.result;
      const l = res as { okLatest?: unknown; latestInfo?: unknown } | undefined;
      if (__DEV__ && l?.okLatest !== true) console.log(`[StudioRefresher] bài đăng mới không đọc được: ${String(l?.latestInfo ?? '')}`);
      postsDone.current = res?.postsDone === true;
      const many = res?.avatars;
      const list: unknown[] = Array.isArray(many) ? many : [res?.avatar];
      avatarUrls.current = list.filter((u): u is string => typeof u === 'string' && u.startsWith('https://')).slice(0, 30);
      // captureScript chỉ báo 'enrich' sau khi đã gửi hết body → xong luôn
      complete();
    }
  };

  return (
    <View style={styles.hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView
        ref={web}
        style={styles.web}
        source={{ uri: MONETIZATION }}
        contentMode={DESKTOP_MODE}
        userAgent={DESKTOP_UA}
        dataStoreIdentifier={dataStoreId}
        // WebRTC gửi STUN bằng UDP, không qua proxy của kho → lộ IP thật (đã đo). Tắt hẳn (xem bản vá webview).
        webRTCDisabled
        isolatedBridgeEvent={ev}
        onMessage={onMessage}
        webviewDebuggingEnabled={__DEV__}
        onLoadEnd={() => {
          mark('tải xong');
          // Mỗi lần trang tải xong (kể cả chuyển trang trong SPA): theo dõi lại – app bỏ qua URL đã thấy
          if (!captured.current) web.current?.injectJavaScript(watchScript(ev));
        }}
        onNavigationStateChange={(nav: WebViewNavigation) => {
          if (isLoginUrl(nav.url)) finish({ kind: 'expired', ms: ms() });
        }}
        onError={(e: WebViewErrorEvent) =>
          finish({ kind: 'error', message: e.nativeEvent.description || 'Lỗi tải trang', ms: ms(), timeline: timeline() })
        }
      />
    </View>
  );
}

/** API trang gọi xong → tên mốc trong timeline */
const MILESTONES: [string, string][] = [
  ['/m10n_center/reward_analytics', 'doanh thu'],
  ['/m10n_center/reward_analytics_per_post', 'video'],
  ['/m10n_center/all_programs', 'chương trình'],
];

const styles = StyleSheet.create({
  // Kích thước như màn hình desktop, nằm TRONG khung cửa sổ (WebKit có thể giảm tốc view nằm ngoài màn hình
  // hoặc trong suốt hẳn – bản desktop cũng tắt backgroundThrottling). Gần như vô hình, không nhận chạm.
  hidden: { position: 'absolute', left: 0, top: 0, width: 1280, height: 900, opacity: 0.01 },
  web: { flex: 1 },
});
