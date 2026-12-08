import React from 'react';
import { ActivityIndicator, Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ChannelStats, TiktokAccount } from '../../core';
import { money } from '../format';
import { useTiktok } from '../store';
import { ProgramStatusCompact } from './ProgramStatus';
import { C, toneColor, type Tone } from './theme';

const DOT: Record<TiktokAccount['status'], Tone> = { new: '', ok: 'ok', expired: 'warn', error: 'err' };

export function Avatar({ account, size = 36 }: { account: TiktokAccount; size?: number }) {
  const box = { width: size, height: size, borderRadius: size / 2 };
  if (account.avatar) return <Image style={[s.avatar, box]} source={{ uri: account.avatar }} accessibilityIgnoresInvertColors />;
  const initial = (account.username ?? account.label).replace(/^@/, '').charAt(0).toUpperCase() || '?';
  return (
    <View style={[s.avatar, s.letter, box]}>
      <Text style={[s.letterText, { fontSize: size * 0.42 }]}>{initial}</Text>
    </View>
  );
}

/**
 * Một dòng gọn trong danh sách: tên, tiền 5 ngày, tiền tháng, nút làm mới / đăng nhập lại / xoá.
 * Chạm vào dòng để mở màn chi tiết (ChannelCard).
 */
export function ChannelRow({
  account,
  stats,
  monthLabel,
  onOpen,
}: {
  account: TiktokAccount;
  stats: ChannelStats;
  monthLabel: string;
  onOpen: () => void;
}) {
  const busy = useTiktok((st) => st.busy[account.id]);
  const { openStudio, refresh, remove } = useTiktok.getState();
  const cur = stats.currency;
  const refreshed = !!account.lastRefreshAt;
  const needLogin = account.status === 'new' || account.status === 'expired';
  const dot = DOT[account.status];

  const confirmRemove = () =>
    Alert.alert('Xoá tài khoản', `Xoá "${account.label}"? Đăng nhập và số liệu đã lưu của tài khoản này sẽ bị xoá khỏi máy.`, [
      { text: 'Huỷ', style: 'cancel' },
      { text: 'Xoá', style: 'destructive', onPress: () => remove(account.id) },
    ]);

  // Hết phiên / chưa đăng nhập đã có nút "Đăng nhập (lại)" và chấm màu → chỉ ghi chú khi đang chạy hoặc lỗi
  const note = busy ?? (account.status === 'error' ? account.lastError : undefined);

  return (
    <Pressable
      onPress={onOpen}
      style={({ pressed }) => [s.row, pressed && s.pressed]}
      accessibilityRole="button"
      accessibilityHint="Mở chi tiết kênh">
      <Avatar account={account} />
      <View style={s.main}>
        <View style={s.nameLine}>
          <View style={[s.dot, { backgroundColor: dot ? toneColor(dot) : C.text3 }]} />
          <Text style={s.name} numberOfLines={1}>
            {account.label}
          </Text>
        </View>
        <View style={s.money}>
          <Text style={s.moneyItem} numberOfLines={1}>
            <Text style={s.moneyLabel}>5 ngày </Text>
            {refreshed ? money(stats.recentTotal, cur) : '—'}
          </Text>
          <Text style={s.moneyItem} numberOfLines={1}>
            <Text style={s.moneyLabel}>{monthLabel} </Text>
            {refreshed ? money(stats.monthRevenue, cur) : '—'}
          </Text>
        </View>
        {account.status !== 'new' && refreshed && (
          <ProgramStatusCompact program={stats.program} violations30d={stats.disqualified30d.length} />
        )}
        {!!note && (
          <View style={s.noteLine}>
            {!!busy && <ActivityIndicator size="small" color={C.text2} style={s.spin} />}
            <Text style={[s.note, !busy && s.noteWarn]} numberOfLines={1}>
              {note}
            </Text>
          </View>
        )}
      </View>
      <View style={s.actions}>
        {needLogin ? (
          <Pressable
            style={({ pressed }) => [s.loginBtn, pressed && s.pressedBtn, !!busy && s.off]}
            disabled={!!busy}
            onPress={() => openStudio(account.id)}
            hitSlop={4}>
            <Text style={s.loginText}>{account.status === 'new' ? 'Đăng nhập' : 'Đăng nhập lại'}</Text>
          </Pressable>
        ) : (
          <Pressable
            style={({ pressed }) => [s.iconBtn, pressed && s.pressedBtn, !!busy && s.off]}
            disabled={!!busy}
            onPress={() => refresh(account.id)}
            accessibilityLabel="Làm mới"
            hitSlop={4}>
            <Text style={s.icon}>↻</Text>
          </Pressable>
        )}
        <Pressable
          style={({ pressed }) => [s.iconBtn, pressed && s.pressedBtn, !!busy && s.off]}
          disabled={!!busy}
          onPress={confirmRemove}
          accessibilityLabel="Xoá tài khoản"
          hitSlop={4}>
          <Text style={[s.icon, s.danger]}>✕</Text>
        </Pressable>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: C.bg2,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 10,
  },
  pressed: { backgroundColor: C.bg3 },
  avatar: { backgroundColor: C.bg4 },
  letter: { alignItems: 'center', justifyContent: 'center', backgroundColor: C.accent },
  letterText: { color: '#fff', fontWeight: '700' },
  main: { flex: 1, minWidth: 0, gap: 3 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  name: { flex: 1, color: C.text, fontSize: 14.5, fontWeight: '700' },
  money: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 },
  moneyItem: { color: C.text, fontSize: 13.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  moneyLabel: { color: C.text3, fontSize: 12, fontWeight: '400' },
  noteLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  spin: { transform: [{ scale: 0.7 }] },
  note: { flex: 1, color: C.text2, fontSize: 11.5 },
  noteWarn: { color: C.warn },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.bg3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressedBtn: { backgroundColor: C.bg4 },
  icon: { color: C.text, fontSize: 16 },
  danger: { color: C.err, fontSize: 14 },
  loginBtn: { height: 34, paddingHorizontal: 10, borderRadius: 7, backgroundColor: C.accent, justifyContent: 'center' },
  loginText: { color: '#fff', fontSize: 12.5, fontWeight: '600' },
  off: { opacity: 0.45 },
});
