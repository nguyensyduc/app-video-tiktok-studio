import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import WebView, { type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import type { WebViewErrorEvent } from 'react-native-webview/lib/WebViewTypes';
import { parseVideoInsight, VIDEO_INSIGHT_TYPES, type VideoInsight } from '../core';
import { hasInsightData, insightParamsOf, type InsightParams } from './insight';
import { DESKTOP_MODE, DESKTOP_UA, insightWatchScript, isLoginUrl, newBridgeEvent, videoAnalyticsUrl } from './scripts';

export type VideoInsightResult =
  | { kind: 'ok'; data: VideoInsight; params: InsightParams | null }
  | { kind: 'expired' }
  | { kind: 'error'; message: string };

/** Trang phân tích video thường gọi số liệu sau 3–4 giây; chờ tối đa bấy nhiêu */
const TIMEOUT_MS = 30_000;
const TIMEOUT_MSG = 'TikTok Studio không trả số liệu của video này (hết thời gian chờ). Thử lại sau.';
const BAD_MSG = 'Không đọc được số liệu video từ TikTok Studio. Thử lại sau.';

/**
 * Cách dự phòng khi chưa gọi thẳng được (insight.ts): WebView ẩn mở trang phân tích của MỘT video trong TikTok Studio
 * (như người dùng bấm vào video trong Studio), chờ trang tự gọi insight rồi đọc lại đủ số liệu (scripts.ts
 * insightWatchScript). Chạy trong kho WebView của tài khoản – proxy phải gắn xong TRƯỚC khi mount
 * (store.loadVideoInsight). Gọi onDone đúng một lần.
 */
export function VideoInsightFetcher({
  dataStoreId,
  videoId,
  onDone,
}: {
  /** UUID kho dữ liệu WebView của tài khoản (native.ts storeIdOf) */
  dataStoreId: string;
  videoId: string;
  onDone: (r: VideoInsightResult) => void;
}) {
  const web = useRef<React.ElementRef<typeof WebView>>(null);
  const ev = useRef(newBridgeEvent()).current;
  const url = useRef(videoAnalyticsUrl(videoId)).current;
  const finished = useRef(false);
  const injected = useRef(false);
  const started = useRef(Date.now());

  const finish = (r: VideoInsightResult) => {
    if (finished.current) return;
    finished.current = true;
    if (__DEV__) console.log(`[VideoInsight] trang video: ${r.kind} ${Date.now() - started.current}ms`);
    onDone(r);
  };

  useEffect(() => {
    const t = setTimeout(() => finish({ kind: 'error', message: TIMEOUT_MSG }), TIMEOUT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: { type?: string; body?: unknown; url?: unknown };
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'insight') {
      let body: unknown = null;
      try {
        body = JSON.parse(String(msg.body ?? ''));
      } catch {}
      const data = parseVideoInsight(body);
      const params = typeof msg.url === 'string' ? insightParamsOf([msg.url]) : null;
      finish(data && hasInsightData(data) ? { kind: 'ok', data, params } : { kind: 'error', message: BAD_MSG });
    } else if (msg.type === 'insightError') {
      finish({ kind: 'error', message: BAD_MSG });
    }
  };

  return (
    <View style={styles.hidden} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <WebView
        ref={web}
        style={styles.web}
        source={{ uri: url }}
        contentMode={DESKTOP_MODE}
        userAgent={DESKTOP_UA}
        dataStoreIdentifier={dataStoreId}
        // WebRTC gửi STUN bằng UDP, không qua proxy của kho → lộ IP thật (đã đo). Tắt hẳn (xem bản vá webview).
        webRTCDisabled
        isolatedBridgeEvent={ev}
        onMessage={onMessage}
        webviewDebuggingEnabled={__DEV__}
        onLoadEnd={(e) => {
          // Chèn đúng một lần, khi đã ở trang phân tích video (script tự đợi request của trang, kể cả đã xong trước đó)
          if (injected.current || !e.nativeEvent.url.includes('/tiktokstudio/analytics/')) return;
          injected.current = true;
          web.current?.injectJavaScript(insightWatchScript(ev, videoId, VIDEO_INSIGHT_TYPES));
        }}
        onNavigationStateChange={(nav: WebViewNavigation) => {
          if (isLoginUrl(nav.url)) finish({ kind: 'expired' });
        }}
        onError={(e: WebViewErrorEvent) => finish({ kind: 'error', message: e.nativeEvent.description || 'Lỗi tải trang' })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Như StudioRefresher: kích thước màn hình desktop, nằm trong khung cửa sổ, gần như vô hình, không nhận chạm
  hidden: { position: 'absolute', left: 0, top: 0, width: 1280, height: 900, opacity: 0.01 },
  web: { flex: 1 },
});
