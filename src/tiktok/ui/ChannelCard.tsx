import React, { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { RECENT_DAYS, revenueWindow, shiftDate, windowTotal, type ChannelStats, type TiktokAccount } from '../../core';
import { ago, compactNumber, fullNumber, money, shortDate } from '../format';
import { useTiktok } from '../store';
import { Avatar } from './ChannelRow';
import { DisqualifiedList } from './DisqualifiedList';
import { ProgramStatusRow } from './ProgramStatus';
import { RecentBars } from './RecentBars';
import { Btn, C, Pill, RADIUS, RADIUS_SM, ui, type Tone } from './theme';

const STATUS: Record<TiktokAccount['status'], { text: string; tone: Tone }> = {
  new: { text: 'Chưa đăng nhập', tone: '' },
  ok: { text: 'Đã đăng nhập', tone: 'ok' },
  expired: { text: 'Hết phiên', tone: 'warn' },
  error: { text: 'Lỗi', tone: 'err' },
};

/** Thẻ một kênh (bản desktop: components/tiktok/ChannelCard.tsx) */
export function ChannelCard({
  account,
  stats,
  monthLabel,
  today,
  now,
}: {
  account: TiktokAccount;
  stats: ChannelStats;
  monthLabel: string;
  /** 'YYYY-MM-DD' hôm nay (theo giờ máy) */
  today: string;
  now: number;
}) {
  const busy = useTiktok((s) => s.busy[account.id]);
  const { openStudio, refresh, remove, rename } = useTiktok.getState();
  const [editing, setEditing] = useState(false);
  const [showDq, setShowDq] = useState(false);
  /** Đang xem khung 5 ngày thứ mấy tính lùi từ hôm nay (0 = 5 ngày gần nhất) */
  const [back, setBack] = useState(0);
  const windowEnd = shiftDate(today, -back * RECENT_DAYS);
  const days = back === 0 ? stats.recent : revenueWindow(stats.daily, windowEnd);
  // Lùi được khi khung trước đó vẫn còn chạm tới ngày cũ nhất có số liệu
  const canPrev = !!stats.firstDate && shiftDate(windowEnd, -RECENT_DAYS) >= stats.firstDate;
  const dm = (date: string) => shortDate(date).slice(0, 5);
  const st = STATUS[account.status];
  const cur = stats.currency;
  const refreshed = !!account.lastRefreshAt;

  const commitName = (v: string) => {
    setEditing(false);
    if (v.trim() && v.trim() !== account.label) rename(account.id, v.trim());
  };
  const confirmRemove = () =>
    Alert.alert('Xoá tài khoản', `Xoá "${account.label}"? Đăng nhập và số liệu đã lưu của tài khoản này sẽ bị xoá khỏi máy.`, [
      { text: 'Huỷ', style: 'cancel' },
      { text: 'Xoá', style: 'destructive', onPress: () => remove(account.id) },
    ]);

  return (
    <View style={[s.card, !!busy && s.cardBusy]}>
      <View style={s.head}>
        <Avatar account={account} />
        <View style={s.name}>
          {editing ? (
            <TextInput
              style={s.nameInput}
              autoFocus
              defaultValue={account.label}
              maxLength={80}
              returnKeyType="done"
              selectTextOnFocus
              onEndEditing={(e) => commitName(e.nativeEvent.text)}
            />
          ) : (
            <Pressable onPress={() => setEditing(true)} accessibilityHint="Chạm để đổi tên" hitSlop={4}>
              <Text style={s.label} numberOfLines={1}>
                {account.label} <Text style={s.pencil}>✎</Text>
              </Text>
            </Pressable>
          )}
          <Text style={ui.muted} numberOfLines={1}>
            {account.nickname ?? (account.username ? `@${account.username}` : '')}
          </Text>
        </View>
        <Pill text={st.text} tone={st.tone} />
      </View>

      {account.status !== 'new' && (
        <ProgramStatusRow program={stats.program} violations30d={refreshed ? stats.disqualified30d.length : null} />
      )}

      <View style={[s.metric, s.wide]}>
        <View style={s.pager}>
          <Pressable
            style={[s.chev, !canPrev && s.chevOff]}
            disabled={!canPrev}
            onPress={() => setBack((b) => b + 1)}
            accessibilityLabel="5 ngày trước đó"
            hitSlop={6}>
            <Text style={s.chevText}>‹</Text>
          </Pressable>
          <Text style={[ui.label, s.pagerLabel]}>
            {back === 0 ? '5 ngày gần nhất' : `${dm(days[0].date)} – ${dm(days[days.length - 1].date)}`}
          </Text>
          <Pressable
            style={[s.chev, back === 0 && s.chevOff]}
            disabled={back === 0}
            onPress={() => setBack((b) => Math.max(0, b - 1))}
            accessibilityLabel="5 ngày tiếp theo"
            hitSlop={6}>
            <Text style={s.chevText}>›</Text>
          </Pressable>
          {back > 1 && (
            <Pressable onPress={() => setBack(0)} hitSlop={6}>
              <Text style={s.todayLink}>Hôm nay</Text>
            </Pressable>
          )}
        </View>
        <Text style={ui.sub}>
          {stats.latest
            ? `Tổng ${money(windowTotal(days), cur)} · TikTok đã có số đến ${shortDate(stats.latest.date)}`
            : 'Chưa có số liệu'}
        </Text>
        <RecentBars days={days} currency={cur} today={today} />
      </View>

      <View style={s.grid}>
        <View style={s.metric}>
          <Text style={ui.label}>{monthLabel}</Text>
          <Text style={s.value}>{refreshed ? money(stats.monthRevenue, cur) : '—'}</Text>
          <Text style={ui.sub}>{stats.monthDays} ngày có số liệu</Text>
        </View>
        <Pressable
          style={s.metric}
          onPress={() =>
            Alert.alert(
              'RPM 30 ngày',
              'Thu nhập 30 ngày ÷ tổng view 30 ngày × 1000. Tính trên tổng view nên thấp hơn RPM trong app TikTok (tính trên view đủ điều kiện).',
            )
          }>
          <Text style={ui.label}>RPM 30 ngày ⓘ</Text>
          <Text style={s.value}>{stats.rpm != null ? money(stats.rpm, cur, 4) : '—'}</Text>
          <Text style={ui.sub}>{stats.revenue30d != null ? `Theo tổng view · thu nhập ${money(stats.revenue30d, cur)}` : 'Chưa có'}</Text>
        </Pressable>
        <View style={s.metric} accessibilityLabel={stats.views30d != null ? `${fullNumber(stats.views30d)} lượt xem` : undefined}>
          <Text style={ui.label}>View 30 ngày</Text>
          <Text style={s.value}>{compactNumber(stats.views30d)}</Text>
          <Text style={ui.sub}>{stats.viewsTo ? `Đến ngày ${shortDate(stats.viewsTo)}` : 'Chưa có số liệu'}</Text>
        </View>
        <Pressable
          style={({ pressed }) => [s.metric, pressed && refreshed && s.metricPressed]}
          disabled={!refreshed}
          onPress={() => setShowDq(true)}
          accessibilityRole="button">
          <Text style={ui.label}>Video lỗi (30 ngày)</Text>
          <Text style={[s.value, stats.disqualified30d.length > 0 && ui.bad]}>
            {refreshed ? stats.disqualified30d.length : '—'}
          </Text>
          <Text style={ui.sub}>Bấm để xem danh sách ›</Text>
        </Pressable>
      </View>

      {(!!busy || !!account.lastError) && (
        <View style={s.noteRow}>
          {!!busy && <ActivityIndicator size="small" color={C.text2} />}
          <Text style={[s.note, !busy && s.noteErr]}>{busy ?? account.lastError}</Text>
        </View>
      )}

      <View style={s.foot}>
        <Text style={ui.muted}>Cập nhật: {ago(account.lastRefreshAt, now)}</Text>
        <View style={s.footBtns}>
          <Btn
            small
            style={s.flex}
            disabled={!!busy}
            label={account.status === 'new' ? 'Đăng nhập' : account.status === 'expired' ? 'Đăng nhập lại' : 'Mở Studio'}
            kind={account.status === 'new' || account.status === 'expired' ? 'primary' : 'default'}
            onPress={() => openStudio(account.id)}
          />
          <Btn
            small
            style={s.flex}
            disabled={!!busy || account.status === 'new'}
            label="↻ Làm mới"
            onPress={() => refresh(account.id)}
          />
          <Btn small kind="danger" disabled={!!busy} label="Xoá" accessibilityLabel="Xoá tài khoản" onPress={confirmRemove} />
        </View>
      </View>

      <DisqualifiedList title={account.label} videos={stats.disqualified30d} visible={showDq} onClose={() => setShowDq(false)} />
    </View>
  );
}

const s = StyleSheet.create({
  card: { gap: 12, padding: 14, backgroundColor: C.bg2, borderWidth: 1, borderColor: C.line, borderRadius: RADIUS },
  cardBusy: { borderColor: C.line2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, minWidth: 0 },
  label: { color: C.text, fontSize: 15, fontWeight: '700' },
  pencil: { color: C.text3, fontSize: 12, fontWeight: '400' },
  nameInput: {
    height: 30,
    paddingHorizontal: 8,
    backgroundColor: C.bg3,
    borderWidth: 1,
    borderColor: C.line2,
    borderRadius: 5,
    color: C.text,
    fontSize: 14,
  },
  metric: {
    flexGrow: 1,
    flexBasis: '45%',
    gap: 3,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: C.bg3,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: RADIUS_SM,
  },
  metricPressed: { backgroundColor: C.bg4, borderColor: C.line2 },
  wide: { gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  value: { color: C.text, fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: -6 },
  pagerLabel: { minWidth: 118, textAlign: 'center', fontVariant: ['tabular-nums'] },
  chev: { width: 28, height: 26, alignItems: 'center', justifyContent: 'center', borderRadius: 6 },
  chevOff: { opacity: 0.3 },
  chevText: { color: C.text, fontSize: 20, lineHeight: 22 },
  todayLink: { color: C.accent, fontSize: 12, marginLeft: 6 },
  noteRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  note: { flex: 1, fontSize: 12, color: C.text2 },
  noteErr: { color: C.warn },
  foot: { gap: 8 },
  footBtns: { flexDirection: 'row', gap: 6 },
  flex: { flex: 1 },
});
