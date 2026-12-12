import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { WebViewErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import { parseStudioResponses, type CapturedResponse, type ParsedStudio } from '../core';
import { DESKTOP_MODE, DESKTOP_UA, ENRICH_SCRIPT, HOOK_SCRIPT, LITE_SCRIPT, MONETIZATION, isLoginUrl } from './scripts';

const BOOT_SCRIPT = LITE_SCRIPT + HOOK_SCRIPT;

/** timeline: mốc thời gian từng bước, vd. "trang 0.4s · doanh thu 3.1s · …" – để biết đang chậm ở đâu */
export type RefreshResult =
  | { kind: 'ok'; parsed: ParsedStudio; responses: number; avatarUrls: string[]; ms: number; timeline: string }
  | { kind: 'expired'; ms: number }
  | { kind: 'error'; message: string; ms: number; timeline: string };

const TOTAL_TIMEOUT_MS = 60_000;
/** Chờ doanh thu + trang đầu danh sách video tối đa bấy nhiêu rồi làm tiếp với những gì đã có */
const MAIN_APIS_TIMEOUT_MS = 25_000;
const PROGRAMS_GRACE_MS = 3_000;

const ok = (r: CapturedResponse, suffix: string) => {
  try {
    const b = r.body as { status_code?: unknown };
    return new URL(r.url).pathname.endsWith(suffix) && b?.status_code === 0;
  } catch {
    return false;
  }
};

/**
 * WebView ẩn: mở trang Monetization của TikTok Studio, bắt JSON qua HOOK_SCRIPT, chạy ENRICH_SCRIPT,
 * rồi parse bằng đúng parser của bản desktop. Gọi onDone đúng một lần rồi có thể unmount.
 */
export function StudioRefresher({
  dataStoreId,
  onDone,
  onStep,
}: {
  /** UUID kho dữ liệu WebView của tài khoản (native.ts storeIdOf) */
  dataStoreId: string;
  onDone: (r: RefreshResult) => void;
  onStep?: (s: string) => void;
}) {
  const web = useRef<React.ElementRef<typeof WebView>>(null);
  const responses = useRef<CapturedResponse[]>([]);
  const started = useRef(Date.now());
  const finished = useRef(false);
  const enriched = useRef(false);
  const avatarUrls = useRef<string[]>([]);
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

  const has = (suffix: string) => responses.current.some((r) => ok(r, suffix));

  const runEnrich = () => {
    if (enriched.current || finished.current) return;
    enriched.current = true;
    mark('enrich');
    onStep?.('Đang đọc lượt xem và danh sách video…');
    web.current?.injectJavaScript(ENRICH_SCRIPT);
    // Phòng khi script lỗi và không gửi 'enrich' về
    later(() => complete(), 20_000);
  };

  const complete = () => {
    if (finished.current) return;
    if (!has('/m10n_center/reward_analytics')) {
      finish({ kind: 'error', message: 'Không đọc được doanh thu từ TikTok Studio', ms: ms(), timeline: timeline() });
      return;
    }
    mark('xong');
    finish({
      kind: 'ok',
      parsed: parseStudioResponses(responses.current),
      responses: responses.current.length,
      avatarUrls: avatarUrls.current,
      ms: ms(),
      timeline: timeline(),
    });
  };

  const maybeEnrich = () => {
    if (enriched.current) return;
    if (has('/m10n_center/reward_analytics') && has('/m10n_center/reward_analytics_per_post')) {
      // Trạng thái chương trình thường về cùng lúc – chờ thêm chút nếu chưa có
      if (has('/m10n_center/all_programs')) runEnrich();
      else later(runEnrich, PROGRAMS_GRACE_MS);
    }
  };

  useEffect(() => {
    onStep?.('Đang mở trang Monetization…');
    later(() => {
      // Tài khoản không có danh sách video → làm tiếp với doanh thu nếu có
      if (!enriched.current && has('/m10n_center/reward_analytics')) runEnrich();
    }, MAIN_APIS_TIMEOUT_MS);
    later(() => complete(), TOTAL_TIMEOUT_MS);
    const pending = timers.current; // cùng một mảng suốt vòng đời component
    return () => pending.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: { type?: string; url?: string; body?: unknown; result?: { avatar?: unknown; avatars?: unknown } };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'hooked') {
      mark('trang');
    } else if (msg.type === 'resp' && typeof msg.url === 'string') {
      const r = { url: msg.url, body: msg.body };
      responses.current.push(r);
      for (const [suffix, label] of MILESTONES) if (ok(r, suffix)) mark(label);
      maybeEnrich();
    } else if (msg.type === 'enrich') {
      const res = msg.result;
      const many = res?.avatars;
      const list: unknown[] = Array.isArray(many) ? many : [res?.avatar];
      avatarUrls.current = list.filter((u): u is string => typeof u === 'string' && u.startsWith('https://')).slice(0, 30);
      // ENRICH_SCRIPT đã đợi HOOK_SCRIPT gửi hết response trước khi báo 'enrich' → xong luôn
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
        injectedJavaScriptBeforeContentLoaded={BOOT_SCRIPT}
        onMessage={onMessage}
        webviewDebuggingEnabled={__DEV__}
        onLoadEnd={() => mark('tải xong')}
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

/** API → tên mốc trong timeline */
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
