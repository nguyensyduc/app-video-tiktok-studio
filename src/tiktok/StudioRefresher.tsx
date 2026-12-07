import React, { useEffect, useRef } from 'react';
import { StyleSheet } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { WebViewErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import { parseStudioResponses, type CapturedResponse, type ParsedStudio } from '../core';
import { DESKTOP_UA, ENRICH_SCRIPT, HOOK_SCRIPT, MONETIZATION, isLoginUrl } from './scripts';

export type RefreshResult =
  | { kind: 'ok'; parsed: ParsedStudio; responses: number; avatarUrl?: string; ms: number }
  | { kind: 'expired'; ms: number }
  | { kind: 'error'; message: string; ms: number };

const TOTAL_TIMEOUT_MS = 60_000;
/** Chờ doanh thu + trang đầu danh sách video tối đa bấy nhiêu rồi làm tiếp với những gì đã có */
const MAIN_APIS_TIMEOUT_MS = 25_000;
const PROGRAMS_GRACE_MS = 3_000;
const SETTLE_MS = 1_500;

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
export function StudioRefresher({ onDone, onStep }: { onDone: (r: RefreshResult) => void; onStep?: (s: string) => void }) {
  const web = useRef<React.ElementRef<typeof WebView>>(null);
  const responses = useRef<CapturedResponse[]>([]);
  const started = useRef(Date.now());
  const finished = useRef(false);
  const enriched = useRef(false);
  const avatarUrl = useRef<string | undefined>(undefined);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const later = (fn: () => void, ms: number) => timers.current.push(setTimeout(fn, ms));
  const finish = (r: RefreshResult) => {
    if (finished.current) return;
    finished.current = true;
    timers.current.forEach(clearTimeout);
    onDone(r);
  };
  const ms = () => Date.now() - started.current;

  const has = (suffix: string) => responses.current.some((r) => ok(r, suffix));

  const runEnrich = () => {
    if (enriched.current || finished.current) return;
    enriched.current = true;
    onStep?.('Đang đọc lượt xem và danh sách video…');
    web.current?.injectJavaScript(ENRICH_SCRIPT);
    // Phòng khi script lỗi và không gửi 'enrich' về
    later(() => complete(), 20_000);
  };

  const complete = () => {
    if (finished.current) return;
    if (!has('/m10n_center/reward_analytics')) {
      finish({ kind: 'error', message: 'Không đọc được doanh thu từ TikTok Studio', ms: ms() });
      return;
    }
    finish({
      kind: 'ok',
      parsed: parseStudioResponses(responses.current),
      responses: responses.current.length,
      avatarUrl: avatarUrl.current,
      ms: ms(),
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
    let msg: { type?: string; url?: string; body?: unknown; result?: { avatar?: unknown } };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'resp' && typeof msg.url === 'string') {
      responses.current.push({ url: msg.url, body: msg.body });
      maybeEnrich();
    } else if (msg.type === 'enrich') {
      const a = msg.result?.avatar;
      if (typeof a === 'string' && a.startsWith('https://')) avatarUrl.current = a;
      later(complete, SETTLE_MS);
    }
  };

  return (
    <WebView
      ref={web}
      style={styles.hidden}
      source={{ uri: MONETIZATION }}
      userAgent={DESKTOP_UA}
      injectedJavaScriptBeforeContentLoaded={HOOK_SCRIPT}
      onMessage={onMessage}
      sharedCookiesEnabled
      onNavigationStateChange={(nav: WebViewNavigation) => {
        if (isLoginUrl(nav.url)) finish({ kind: 'expired', ms: ms() });
      }}
      onError={(e: WebViewErrorEvent) => finish({ kind: 'error', message: e.nativeEvent.description || 'Lỗi tải trang', ms: ms() })}
    />
  );
}

const styles = StyleSheet.create({
  // Kích thước như màn hình desktop nhưng nằm ngoài màn hình – trang vẫn chạy JS bình thường
  hidden: { position: 'absolute', left: -10000, top: 0, width: 1280, height: 900, opacity: 0 },
});
