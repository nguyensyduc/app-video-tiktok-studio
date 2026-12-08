import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, AppState, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { computeStats } from '../../core';
import { compactNumber, money } from '../format';
import { LoginModal } from '../LoginModal';
import { multiAccountSupported, storeIdOf } from '../native';
import { useTiktok } from '../store';
import { StudioRefresher } from '../StudioRefresher';
import { ChannelDetail } from './ChannelDetail';
import { ChannelRow } from './ChannelRow';
import { MonthPicker, monthLabelOf } from './MonthPicker';
import { Btn, C, RADIUS, ui } from './theme';

/**
 * Màn hình kênh TikTok (bản desktop: components/tiktok/ChannelsView.tsx).
 * Trên điện thoại danh sách chỉ hiện dòng gọn (ChannelRow); chạm vào dòng mở chi tiết (ChannelDetail).
 */
export function ChannelsScreen() {
  const state = useTiktok((st) => st.state);
  const month = useTiktok((st) => st.month);
  const anyBusy = useTiktok((st) => Object.keys(st.busy).length > 0);
  const { load, add, refreshAll } = useTiktok.getState();
  /** Tài khoản đang mở màn chi tiết */
  const [openId, setOpenId] = useState<string | null>(null);
  // Cập nhật "x phút trước" và mốc 0h mỗi phút
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Mở app: hiện ngay số liệu đã lưu rồi tự làm mới mọi tài khoản đã đăng nhập.
  // Quay lại từ nền: chỉ làm mới tài khoản có dữ liệu cũ hơn 30 phút (như khi mở tab ở bản desktop).
  useEffect(() => {
    load().then(() => refreshAll());
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') {
        setNow(Date.now());
        refreshAll(true);
      }
    });
    return () => sub.remove();
  }, [load, refreshAll]);

  const accounts = useMemo(() => state?.accounts ?? [], [state?.accounts]);
  const stats = useMemo(
    () => Object.fromEntries(accounts.map((a) => [a.id, computeStats(state?.data[a.id], month, now)])),
    [accounts, state?.data, month, now],
  );
  const monthLabel = monthLabelOf(month, now);

  const totals = useMemo(() => {
    const list = Object.values(stats);
    const currencies = new Set(list.map((x) => x.currency));
    return {
      currency: [...currencies][0] ?? 'USD',
      same: currencies.size <= 1,
      recent: list.reduce((t, x) => t + x.recentTotal, 0),
      month: list.reduce((t, x) => t + x.monthRevenue, 0),
      dq: list.reduce((t, x) => t + x.disqualified30d.length, 0),
      views: list.some((x) => x.views30d != null) ? list.reduce((t, x) => t + (x.views30d ?? 0), 0) : null,
    };
  }, [stats]);

  if (!state) {
    return (
      <View style={s.loading}>
        <ActivityIndicator color={C.text2} />
      </View>
    );
  }

  const opened = accounts.find((a) => a.id === openId);

  return (
    <>
      <ScrollView
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => refreshAll()} tintColor={C.text2} />}>
        <View style={s.titleRow}>
          <Text style={s.h1}>Kênh TikTok · Creator Rewards</Text>
          {anyBusy && <ActivityIndicator size="small" color={C.text2} accessibilityLabel="Đang cập nhật" />}
        </View>

        <View style={s.toolbar}>
          <MonthPicker now={now} />
          <View style={s.spacer} />
          <Btn
            small
            label="↻ Làm mới tất cả"
            disabled={!accounts.some((a) => a.status !== 'new')}
            onPress={() => refreshAll()}
          />
          <Btn small kind="primary" label="+ Thêm" accessibilityLabel="Thêm tài khoản" onPress={add} />
        </View>

        {accounts.length > 0 && (
          <View style={s.summary}>
            <View style={s.sumItem}>
              <Text style={ui.label} numberOfLines={1}>
                5 ngày · {accounts.length} kênh
              </Text>
              <Text style={s.sumValue} numberOfLines={1} adjustsFontSizeToFit>
                {totals.same ? money(totals.recent, totals.currency) : 'Khác loại tiền'}
              </Text>
            </View>
            <View style={s.sumItem}>
              <Text style={ui.label} numberOfLines={1}>
                {monthLabel}
              </Text>
              <Text style={s.sumValue} numberOfLines={1} adjustsFontSizeToFit>
                {totals.same ? money(totals.month, totals.currency) : 'Khác loại tiền'}
              </Text>
            </View>
            <View style={s.sumItem}>
              <Text style={ui.label} numberOfLines={1}>
                View 30 ngày
              </Text>
              <Text style={s.sumValue}>{compactNumber(totals.views)}</Text>
            </View>
            <View style={s.sumItem}>
              <Text style={ui.label} numberOfLines={1}>
                Video lỗi 30 ngày
              </Text>
              <Text style={[s.sumValue, totals.dq > 0 && ui.bad]}>{totals.dq}</Text>
            </View>
          </View>
        )}

        {accounts.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyTitle}>Chưa có tài khoản nào.</Text>
            <Text style={[ui.hint, s.center]}>
              Bấm Thêm tài khoản, đăng nhập TikTok (nên dùng mã QR) rồi bấm Xong. App tự đọc số liệu từ trang Monetization của
              TikTok Studio; lần sau chỉ cần bấm Làm mới.
            </Text>
            <Btn kind="primary" label="+ Thêm tài khoản" onPress={add} style={s.emptyBtn} />
          </View>
        ) : (
          <View style={s.list}>
            {accounts.map((a) => (
              <ChannelRow key={a.id} account={a} stats={stats[a.id]} monthLabel={monthLabel} onOpen={() => setOpenId(a.id)} />
            ))}
          </View>
        )}

        {/* <Text style={[ui.hint, s.foot]}>
          Chạm vào kênh để xem chi tiết (từng ngày, view, RPM, video lỗi). Số liệu thường trễ 1–2 ngày. Đăng nhập được lưu
          riêng cho từng tài khoản trên máy này, app không lưu mật khẩu. Kéo xuống để làm mới tất cả.
          {multiAccountSupported ? '' : '\nThiết bị dưới iOS 17: chỉ dùng được 1 tài khoản.'}
        </Text> */}
      </ScrollView>

      <ChannelDetail
        account={opened}
        stats={opened ? stats[opened.id] : undefined}
        monthLabel={monthLabel}
        now={now}
        onClose={() => setOpenId(null)}
      />
      <RefreshHost />
      <StudioHost />
    </>
  );
}

/** WebView ẩn đọc số liệu cho tài khoản đang đến lượt trong hàng đợi */
function RefreshHost() {
  const active = useTiktok((s) => s.active);
  if (!active) return null;
  const { finishRefresh, setStep } = useTiktok.getState();
  return (
    <StudioRefresher
      key={active}
      dataStoreId={storeIdOf(active)}
      onDone={(r) => finishRefresh(active, r)}
      onStep={(t) => setStep(active, t)}
    />
  );
}

/** Cửa sổ TikTok Studio của một tài khoản (đăng nhập / xem trực tiếp) */
function StudioHost() {
  const id = useTiktok((s) => s.studio);
  const label = useTiktok((s) => s.state?.accounts.find((a) => a.id === s.studio)?.label ?? '');
  return (
    <LoginModal
      key={id ?? 'none'}
      visible={!!id}
      label={label}
      dataStoreId={id ? storeIdOf(id) : ''}
      onClose={(onStudio) => useTiktok.getState().closeStudio(onStudio)}
    />
  );
}

const s = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  h1: { flex: 1, color: C.text, fontSize: 18, fontWeight: '700' },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  spacer: { flex: 1 },
  summary: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: C.bg2,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: RADIUS,
  },
  sumItem: { width: '50%', paddingRight: 8, gap: 2 },
  sumValue: { color: C.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  list: { gap: 8 },
  empty: {
    alignItems: 'center',
    gap: 8,
    padding: 28,
    backgroundColor: C.bg2,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: C.line2,
    borderRadius: RADIUS,
  },
  emptyTitle: { color: C.text, fontSize: 15, fontWeight: '600' },
  center: { textAlign: 'center' },
  emptyBtn: { marginTop: 8, alignSelf: 'stretch' },
  foot: { marginTop: 4 },
});
