import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import type { TiktokProxy } from '../../core';
import { ago } from '../format';
import { checkSummary, nativeConfigOf, proxyAddress, proxyTitle, typeLabel } from '../proxy';
import { ProxyProbe } from '../ProxyProbe';
import type { DragHandle } from './DraggableList';
import { useTiktok } from '../store';
import { C, RADIUS } from './theme';

/**
 * Đầu nhóm trong danh sách: một proxy (hoặc "Mạng trực tiếp"). Thu gọn chỉ hiện IP; chạm để mở chi tiết
 * (loại proxy, kết quả kiểm tra, "+ Tài khoản", "Phát hiện proxy", "Sửa"). Các dòng tài khoản nằm ngay dưới (children).
 */
export function ProxyGroup({
  proxy,
  count,
  now,
  onEdit,
  drag,
  children,
}: {
  /** undefined → nhóm tài khoản không dùng proxy */
  proxy?: TiktokProxy;
  count: number;
  now: number;
  onEdit?: () => void;
  /** Có khi nằm trong DraggableList: nhấn giữ đầu nhóm rồi kéo để đổi vị trí */
  drag?: DragHandle;
  children?: React.ReactNode;
}) {
  const [probe, setProbe] = useState(0);
  /** Thu gọn: chỉ hiện IP. Proxy chưa có tài khoản (vd. vừa thêm) mở sẵn để thấy nút "+ Tài khoản". */
  const [open, setOpen] = useState(count === 0);
  const checking = probe > 0;
  const { add, removeProxy, setProxyCheck } = useTiktok.getState();
  const check = proxy?.check;

  const confirmRemove = () => {
    if (!proxy) return;
    if (count > 0) {
      removeProxy(proxy.id); // báo "đang được dùng"
      return;
    }
    Alert.alert('Xoá proxy', `Xoá proxy ${proxyTitle(proxy)}?`, [
      { text: 'Huỷ', style: 'cancel' },
      { text: 'Xoá', style: 'destructive', onPress: () => removeProxy(proxy.id) },
    ]);
  };

  /** Mỗi proxy chỉ nên có 1 tài khoản: đã có rồi thì hỏi trước khi thêm. Nhóm không proxy thì thêm luôn. */
  const addAccount = () => {
    if (!proxy || count === 0) {
      add(proxy?.id);
      return;
    }
    Alert.alert(
      'Proxy đã có tài khoản',
      `Proxy ${proxyTitle(proxy)} đã có ${count} tài khoản. Mỗi proxy chỉ nên dùng cho 1 tài khoản – nhiều tài khoản chung một IP dễ bị TikTok liên kết với nhau. Vẫn thêm tài khoản?`,
      [
        { text: 'Huỷ', style: 'cancel' },
        { text: 'Cho phép', onPress: () => add(proxy.id) },
      ],
    );
  };

  return (
    <View style={s.group}>
      <View style={[s.head, drag?.dragging && s.headDragging]}>
        <Pressable
          style={s.titleLine}
          onPress={() => setOpen((v) => !v)}
          onLongPress={drag?.start}
          onPressOut={drag?.release}
          delayLongPress={350}
          hitSlop={4}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityHint={`${open ? 'Thu gọn' : 'Xem chi tiết proxy'}${drag ? '. Nhấn giữ rồi kéo để đổi vị trí' : ''}`}>
          <Text style={s.chevron}>{open ? '▾' : '▸'}</Text>
          <Text style={s.title} numberOfLines={1}>
            {proxy ? proxyTitle(proxy) : 'Mạng hiện tại (không proxy)'}
          </Text>
          <Text style={s.count}>{count} TK</Text>
          {/* Chỉ xoá được proxy không còn tài khoản */}
          {proxy && count === 0 && (
            <Pressable onPress={confirmRemove} hitSlop={8} style={s.x} accessibilityLabel="Xoá proxy">
              <Text style={s.xText}>✕</Text>
            </Pressable>
          )}
        </Pressable>

        {open && (
          <>
            <View style={s.metaLine}>
              <Text style={[s.badge, !proxy && s.badgeDirect]}>{proxy ? typeLabel(proxy.type) : 'TRỰC TIẾP'}</Text>
              <Text style={s.sub} numberOfLines={1}>
                {proxy ? (proxy.label ? proxyAddress(proxy) : proxy.username ? `Tài khoản: ${proxy.username}` : 'Không cần đăng nhập proxy') : 'IP của máy này'}
              </Text>
            </View>
            {proxy && (
              <View style={s.checkLine}>
                {checking ? (
                  <>
                    <ActivityIndicator size="small" color={C.text2} style={s.spin} />
                    <Text style={s.sub}>Đang phát hiện proxy…</Text>
                  </>
                ) : (
                  <Text style={[s.sub, check && (check.ok ? s.ok : s.err)]} numberOfLines={2}>
                    {check ? `${check.ok ? '● ' : '✕ '}${checkSummary(check)} · ${ago(check.at, now)}` : 'Chưa phát hiện proxy'}
                  </Text>
                )}
              </View>
            )}

            <View style={s.actions}>
              <Pressable
                style={({ pressed }) => [s.btn, s.btnPrimary, pressed && s.pressedPrimary]}
                onPress={addAccount}
                accessibilityLabel={proxy ? `Thêm tài khoản dùng proxy ${proxyTitle(proxy)}` : 'Thêm tài khoản không dùng proxy'}>
                <Text style={s.btnTextPrimary}>+ Tài khoản</Text>
              </Pressable>
              {proxy && (
                <Pressable
                  style={({ pressed }) => [s.btn, pressed && s.pressedBtn, checking && s.off]}
                  disabled={checking}
                  onPress={() => setProbe((n) => n + 1)}>
                  <Text style={s.btnText}>Phát hiện proxy</Text>
                </Pressable>
              )}
              {proxy && (
                <Pressable style={({ pressed }) => [s.btn, pressed && s.pressedBtn]} onPress={onEdit}>
                  <Text style={s.btnText}>Sửa</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </View>

      {count > 0 && <View style={s.rows}>{children}</View>}

      {proxy && checking && (
        <ProxyProbe
          key={probe}
          proxyId={proxy.id}
          config={nativeConfigOf(proxy)}
          onDone={(r) => {
            setProxyCheck(proxy.id, r);
            setProbe(0);
          }}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: 6 },
  head: {
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: C.bg3,
    borderWidth: 1,
    borderColor: C.line2,
    borderRadius: RADIUS,
  },
  headDragging: { borderColor: C.accent },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chevron: { width: 12, color: C.text3, fontSize: 13 },
  metaLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  badge: {
    color: C.accent,
    backgroundColor: C.accentSoft,
    fontSize: 10.5,
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
  },
  badgeDirect: { color: C.text2, backgroundColor: C.bg4 },
  title: { flex: 1, color: C.text, fontSize: 14.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  count: { color: C.text3, fontSize: 12 },
  x: { paddingLeft: 4 },
  xText: { color: C.err, fontSize: 14 },
  sub: { flexShrink: 1, color: C.text3, fontSize: 12, fontVariant: ['tabular-nums'] },
  ok: { color: C.ok },
  err: { color: C.err },
  checkLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  spin: { transform: [{ scale: 0.7 }] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  btn: {
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.bg2,
    justifyContent: 'center',
  },
  btnPrimary: { backgroundColor: C.accent, borderColor: C.accent },
  pressedBtn: { backgroundColor: C.bg4 },
  pressedPrimary: { opacity: 0.85 },
  btnText: { color: C.text, fontSize: 12.5, fontWeight: '600' },
  btnTextPrimary: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
  off: { opacity: 0.45 },
  rows: { gap: 6, paddingLeft: 10, borderLeftWidth: 2, borderColor: C.line2, marginLeft: 6 },
});
