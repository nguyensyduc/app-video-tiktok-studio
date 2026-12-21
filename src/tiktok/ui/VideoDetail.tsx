import React, { useEffect } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { dateKey, needsVideoRewards, videoRpm, type VideoStat } from '../../core';
import { ago, compactNumber, dateTime, fullNumber, money } from '../format';
import { useTiktok } from '../store';
import { thumbUri } from '../thumbs';
import { RecentBars } from './RecentBars';
import { Btn, C, Pill, RADIUS, RADIUS_SM, ui } from './theme';
import { VIDEO_STATUS } from './VideoList';

/**
 * Màn chi tiết một video (mở từ danh sách video trong ChannelDetail, quay lại bằng nút ‹).
 * Mở ra là đọc thu nhập 7 ngày đầu nếu chưa có / chưa chốt (store.loadVideoRewards – trang phân tích video của TikTok
 * Studio, qua proxy của tài khoản). Số đã chốt chỉ đọc một lần.
 */
export function VideoDetail({ accountId, videoId, onBack }: { accountId: string; videoId: string; onBack: () => void }) {
  const data = useTiktok((st) => st.state?.data[accountId]);
  const v = data?.videos.find((x) => x.id === videoId);
  const cur = data?.currency ?? 'USD';

  // Mở màn → đọc thu nhập theo ngày nếu cần (một lần cho mỗi lần mở)
  useEffect(() => {
    const found = useTiktok.getState().state?.data[accountId]?.videos.find((x) => x.id === videoId);
    if (found && needsVideoRewards(found)) useTiktok.getState().loadVideoRewards(accountId, videoId);
  }, [accountId, videoId]);

  return (
    <View style={s.root}>
      <View style={s.head}>
        <Pressable style={s.back} onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Quay lại danh sách video">
          <Text style={s.backIcon}>‹</Text>
          <Text style={s.backText}>Kênh</Text>
        </Pressable>
        <Text style={s.title} numberOfLines={1}>
          Chi tiết video
        </Text>
        <View style={s.back} />
      </View>
      {!v ? (
        <Text style={[ui.hint, s.pad]}>Không còn số liệu của video này.</Text>
      ) : (
        <ScrollView contentContainerStyle={s.body}>
          <Summary v={v} currency={cur} />
          <DailyRewards v={v} accountId={accountId} currency={cur} />
          <Text style={ui.hint}>
            Lượt xem, tim, bình luận, thu nhập và RPM là tổng từ lúc đăng tới lần làm mới gần nhất ({ago(v.updatedAt)}). RPM =
            thu nhập ÷ lượt xem × 1000 (TikTok Studio web không có view đủ điều kiện của từng video nên thấp hơn RPM trong
            app TikTok).
          </Text>
        </ScrollView>
      )}
    </View>
  );
}

function Summary({ v, currency }: { v: VideoStat; currency: string }) {
  const uri = thumbUri(v.thumbFile);
  const rpm = videoRpm(v);
  const st = VIDEO_STATUS[v.status];
  return (
    <View style={s.card}>
      <View style={s.top}>
        {/* Ảnh bìa là file trong máy, đã tải qua proxy của tài khoản. Không cho <Image> tải link CDN (lộ IP thật). */}
        {uri ? <Image source={{ uri }} style={s.thumb} accessibilityIgnoresInvertColors /> : <View style={s.thumb} />}
        <View style={s.info}>
          <Text style={[s.videoTitle, !v.title && s.dim]} selectable>
            {v.title || v.id}
          </Text>
          <Text style={ui.sub}>Đăng {dateTime(v.publishedAt)}</Text>
          <Pill text={st.text} tone={st.tone} small />
        </View>
      </View>
      <View style={s.grid}>
        <Metric label="Thu nhập" value={money(v.rewards, currency)} />
        <Metric label="RPM" value={rpm != null ? money(rpm, currency, 4) : '—'} />
      </View>
      <View style={s.grid}>
        <Metric label="Lượt xem" value={compactNumber(v.views)} full={v.views} />
        <Metric label="Lượt tim" value={compactNumber(v.likes)} full={v.likes} />
        <Metric label="Bình luận" value={compactNumber(v.comments)} full={v.comments} />
      </View>
    </View>
  );
}

function Metric({ label, value, full }: { label: string; value: string; full?: number }) {
  return (
    <View style={s.metric} accessible accessibilityLabel={`${label}: ${full != null ? fullNumber(full) : value}`}>
      <Text style={ui.label}>{label}</Text>
      <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

/** Thu nhập 7 ngày đầu sau khi đăng (biểu đồ cột như "5 ngày gần nhất" của kênh) */
function DailyRewards({ v, accountId, currency }: { v: VideoStat; accountId: string; currency: string }) {
  const fetching = useTiktok((st) => st.videoFetch);
  const error = useTiktok((st) => st.videoRewardsError[v.id]);
  const loading = fetching?.video === v.id;
  const otherLoading = !!fetching && !loading;
  const load = () => useTiktok.getState().loadVideoRewards(accountId, v.id);
  const days = v.dailyRewards;
  const total = (days ?? []).reduce((sum, d) => sum + (d.amount ?? 0), 0);

  let foot: React.ReactNode;
  if (loading) {
    foot = (
      <View style={s.loadingRow}>
        <ActivityIndicator size="small" color={C.text3} />
        <Text style={[ui.hint, s.flex]}>Đang mở trang phân tích video trên TikTok Studio…</Text>
      </View>
    );
  } else if (error) {
    foot = (
      <>
        <Text style={[ui.hint, s.err]}>{error}</Text>
        <Btn label="Thử lại" small onPress={load} disabled={otherLoading} style={s.btn} />
      </>
    );
  } else if (!days) {
    foot = otherLoading ? (
      <Text style={ui.hint}>Đang đọc thu nhập của video khác – đợi xong rồi bấm Tải.</Text>
    ) : (
      <Btn label="Tải thu nhập theo ngày" small onPress={load} style={s.btn} />
    );
  } else {
    foot = (
      <Text style={ui.hint}>
        Cập nhật {ago(v.dailyRewardsAt)}. TikTok chỉ có số theo ngày cho 7 ngày đầu sau khi đăng và chia ngày theo giờ UTC
        (Việt Nam chậm 7 tiếng), nên ngày đầu có thể sớm hơn ngày đăng. Chạm vào cột để xem số của ngày đó.
      </Text>
    );
  }

  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={ui.label}>Thu nhập 7 ngày đầu</Text>
        {!!days?.length && <Text style={ui.muted}>{money(total, currency)}</Text>}
      </View>
      {!!days?.length && (
        <RecentBars
          days={days.map((d) => ({ date: d.date, revenue: d.amount }))}
          currency={currency}
          today={dateKey(Date.now())}
          short
          showByDefault="max"
        />
      )}
      {days?.length === 0 && <Text style={ui.hint}>TikTok không có số theo ngày cho video này.</Text>}
      {foot}
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  back: { flexDirection: 'row', alignItems: 'center', minWidth: 72 },
  backIcon: { color: C.accent, fontSize: 28, lineHeight: 30, marginRight: 2, marginTop: -3 },
  backText: { color: C.accent, fontSize: 15 },
  title: { flex: 1, textAlign: 'center', color: C.text, fontSize: 16, fontWeight: '700' },
  pad: { padding: 16 },
  body: { padding: 12, paddingBottom: 40, gap: 12 },
  card: { padding: 14, borderRadius: RADIUS, backgroundColor: C.bg2, borderWidth: 1, borderColor: C.line, gap: 12 },
  top: { flexDirection: 'row', gap: 14 },
  thumb: { width: 90, height: 160, borderRadius: 8, backgroundColor: C.bg4 },
  info: { flex: 1, minWidth: 0, gap: 6 },
  videoTitle: { color: C.text, fontSize: 15, lineHeight: 21 },
  dim: { color: C.text3 },
  grid: { flexDirection: 'row', gap: 8, marginTop: -4 },
  metric: {
    flex: 1,
    minWidth: 0,
    gap: 3,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: C.bg3,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: RADIUS_SM,
  },
  value: { color: C.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flex: { flex: 1 },
  err: { color: C.err },
  btn: { alignSelf: 'flex-start' },
});
