import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { computeStats } from '../../core';
import { compactNumber, money } from '../format';
import { LoginModal } from '../LoginModal';
import { VideoInsightFetcher } from '../VideoInsightFetcher';
import { appVersionLabel, multiAccountSupported, storeIdOf } from '../native';
import { useTiktok } from '../store';
import { StudioRefresher } from '../StudioRefresher';
import { ChannelDetail } from './ChannelDetail';
import { ChannelRow } from './ChannelRow';
import { DraggableList } from './DraggableList';
import { MonthPicker, monthLabelOf } from './MonthPicker';
import { ProxyForm } from './ProxyForm';
import { ProxyGroup } from './ProxyGroup';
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
  /** Form proxy: 'new' = thêm, mã proxy = sửa, null = đóng */
  const [proxyForm, setProxyForm] = useState<string | null>(null);
  /** Đang kéo đổi vị trí proxy → khoá cuộn */
  const [dragging, setDragging] = useState(false);
  // Cập nhật "x phút trước" và mốc 0h mỗi phút
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  // Mở app / quay lại từ nền: chỉ hiện số liệu đã lưu, KHÔNG tự gọi TikTok.
  // Làm mới khi người dùng bấm "Làm mới tất cả", kéo xuống, hoặc ↻ ở từng kênh (3 kênh cùng lúc).
  useEffect(() => {
    load();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') setNow(Date.now());
    });
    return () => sub.remove();
  }, [load]);

  const accounts = useMemo(() => state?.accounts ?? [], [state?.accounts]);
  const proxies = useMemo(() => state?.proxies ?? [], [state?.proxies]);
  /** Tài khoản không dùng proxy (hoặc proxy không còn) */
  const direct = useMemo(() => accounts.filter((a) => !a.proxyId || !proxies.some((p) => p.id === a.proxyId)), [accounts, proxies]);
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
  const editingProxy = proxyForm && proxyForm !== 'new' ? proxies.find((p) => p.id === proxyForm) : undefined;
  const openAddProxy = () => {
    if (!multiAccountSupported) {
      Alert.alert('Cần iOS 17 trở lên', 'Proxy riêng cho từng tài khoản cần iOS 17 trở lên.');
      return;
    }
    setProxyForm('new');
  };
  const row = (a: (typeof accounts)[number]) => (
    <ChannelRow key={a.id} account={a} stats={stats[a.id]} monthLabel={monthLabel} onOpen={() => setOpenId(a.id)} />
  );

  return (
    <>
      <View style={s.header}>
        {!!appVersionLabel && (
          <Text style={[ui.hint, s.version]} selectable>
            Phiên bản {appVersionLabel}
          </Text>
        )}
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
          <Btn small kind="primary" label="+ Proxy" accessibilityLabel="Thêm proxy" onPress={openAddProxy} />
        </View>
      </View>
      <ScrollView
        scrollEnabled={!dragging}
        contentContainerStyle={s.content}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => refreshAll()} tintColor={C.text2} />}>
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

        {accounts.length === 0 && proxies.length === 0 ? (
          <View style={s.empty}>
            <Text style={s.emptyTitle}>Chưa có proxy hay tài khoản nào.</Text>
            <Text style={[ui.hint, s.center]}>
              Bấm Thêm proxy, nhập proxy rồi bấm Phát hiện proxy để kiểm tra. Lưu xong, bấm "+ Tài khoản" ở proxy đó để đăng
              nhập TikTok (nên dùng mã QR) qua IP của proxy. App tự đọc số liệu từ trang Monetization của TikTok Studio.
            </Text>
            <Btn kind="primary" label="+ Thêm proxy" onPress={openAddProxy} style={s.emptyBtn} />
            <Pressable onPress={() => add()} hitSlop={8} accessibilityRole="button">
              <Text style={s.link}>Thêm tài khoản không dùng proxy</Text>
            </Pressable>
          </View>
        ) : (
          <View style={s.groups}>
            {/* Nhấn giữ đầu nhóm proxy rồi kéo lên/xuống để đổi vị trí */}
            <DraggableList
              items={proxies}
              keyOf={(p) => p.id}
              gap={14}
              onMove={(id, to) => useTiktok.getState().moveProxy(id, to)}
              onDragChange={setDragging}
              renderItem={(p, drag) => {
                const list = accounts.filter((a) => a.proxyId === p.id);
                return (
                  <ProxyGroup proxy={p} count={list.length} now={now} onEdit={() => setProxyForm(p.id)} drag={drag}>
                    {list.map(row)}
                  </ProxyGroup>
                );
              }}
            />
            {direct.length > 0 && (
              <ProxyGroup count={direct.length} now={now}>
                {direct.map(row)}
              </ProxyGroup>
            )}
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
      <ProxyForm
        visible={!!proxyForm && (proxyForm === 'new' || !!editingProxy)}
        proxy={editingProxy}
        onClose={() => setProxyForm(null)}
        onAddDirect={() => {
          setProxyForm(null);
          // Đợi form đóng hẳn rồi mới mở cửa sổ đăng nhập (iOS không mở 2 modal cùng lúc)
          setTimeout(() => add(), 600);
        }}
        onSaved={(id, isNew) => {
          setProxyForm(null);
          if (!isNew) return;
          setTimeout(
            () =>
              Alert.alert('Đã thêm proxy', 'Đăng nhập tài khoản TikTok qua proxy này ngay?', [
                { text: 'Để sau', style: 'cancel' },
                { text: 'Thêm tài khoản', onPress: () => add(id) },
              ]),
            600,
          );
        }}
      />
      <RefreshHost />
      <VideoInsightHost />
      <StudioHost />
    </>
  );
}

/**
 * WebView ẩn đọc số liệu cho các tài khoản đang làm mới (tối đa MAX_PARALLEL cùng lúc), và một WebView ở nền (keep) chỉ
 * mở trang để làm mới cookie + tham số sau khi đã hiện số
 */
function RefreshHost() {
  const active = useTiktok((s) => s.active);
  const refetch = useTiktok((s) => s.refetch);
  const keep = useTiktok((s) => s.keep);
  const { finishRefresh, finishKeep, setStep } = useTiktok.getState();
  return (
    <>
      {active.map((id) => (
        <StudioRefresher
          key={id}
          dataStoreId={storeIdOf(id)}
          refetch={refetch[id]}
          onDone={(r) => finishRefresh(id, r)}
          onStep={(t) => setStep(id, t)}
        />
      ))}
      {!!keep && <StudioRefresher key={`keep:${keep}`} dataStoreId={storeIdOf(keep)} paramsOnly onDone={(r) => finishKeep(keep, r)} />}
    </>
  );
}

/** WebView ẩn mở trang video khi không gọi thẳng được số liệu chi tiết – chỉ mount sau khi đã gắn proxy (page) */
function VideoInsightHost() {
  const f = useTiktok((s) => s.videoFetch);
  if (!f?.page) return null;
  return (
    <VideoInsightFetcher
      key={`${f.id}:${f.video}`}
      dataStoreId={storeIdOf(f.id)}
      videoId={f.video}
      onDone={(r) => useTiktok.getState().finishVideoInsight(r)}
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
  header: {
    paddingHorizontal: 16
  },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { padding: 16, gap: 12, paddingBottom: 32 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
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
  groups: { gap: 14 },
  link: { color: C.text2, fontSize: 13, textDecorationLine: 'underline', marginTop: 4 },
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
  version: { marginTop: 8, fontSize: 14, marginBottom: 8 },
});
