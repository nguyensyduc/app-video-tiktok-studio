import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Line, Path } from 'react-native-svg';
import { dateKey, needsVideoInsight, videoCounts, videoRpm, type VideoInsight, type VideoShare, type VideoStat } from '../../core';
import { ago, compactNumber, dateTime, duration, fullNumber, money, percent } from '../format';
import { useTiktok } from '../store';
import { thumbUri } from '../thumbs';
import { RecentBars } from './RecentBars';
import { Btn, C, Pill, RADIUS, RADIUS_SM, ui } from './theme';
import { VIDEO_STATUS } from './VideoList';

/** Tên nguồn lượt xem của TikTok → tiếng Việt (như app TikTok tiếng Việt) */
const TRAFFIC: Record<string, string> = {
  'For You': 'Dành cho bạn',
  Search: 'Tìm kiếm',
  Follow: 'Đang theo dõi',
  'Personal Profile': 'Trang cá nhân',
  Sound: 'Âm thanh',
  Others: 'Khác',
};

/**
 * Màn chi tiết một video (mở từ danh sách video trong ChannelDetail, quay lại bằng nút ‹).
 * Mở ra là đọc số liệu chi tiết nếu chưa có / đã cũ (store.loadVideoInsight: gọi thẳng API insight qua native, không
 * được thì mở trang phân tích video – cả hai đều qua proxy của tài khoản).
 */
export function VideoDetail({ accountId, videoId, onBack }: { accountId: string; videoId: string; onBack: () => void }) {
  const data = useTiktok((st) => st.state?.data[accountId]);
  const v = data?.videos.find((x) => x.id === videoId);
  const cur = data?.currency ?? 'USD';

  // Mở màn → đọc số liệu nếu cần (một lần cho mỗi lần mở)
  useEffect(() => {
    const found = useTiktok.getState().state?.data[accountId]?.videos.find((x) => x.id === videoId);
    if (found && needsVideoInsight(found)) useTiktok.getState().loadVideoInsight(accountId, videoId);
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
          <LoadState v={v} accountId={accountId} />
          {v.insight && <InsightCards insight={v.insight} currency={cur} />}
          <Text style={ui.hint}>
            Thu nhập và RPM là tổng từ lúc đăng tới lần làm mới gần nhất ({ago(v.updatedAt)}). RPM = thu nhập ÷ lượt xem ×
            1000 (TikTok Studio web không có view đủ điều kiện của từng video nên thấp hơn RPM trong app TikTok). Số theo
            ngày chỉ có cho 7 ngày đầu sau khi đăng; TikTok chia ngày theo giờ UTC (chậm hơn giờ Việt Nam 7 tiếng) nên
            ngày đầu có thể sớm hơn ngày đăng.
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
  const n = videoCounts(v);
  const i = v.insight;
  return (
    <View style={s.card}>
      <View style={s.top}>
        {/* Ảnh bìa là file trong máy, đã tải qua proxy của tài khoản. Không cho <Image> tải link CDN (lộ IP thật). */}
        {uri ? <Image source={{ uri }} style={s.thumb} accessibilityIgnoresInvertColors /> : <View style={s.thumb} />}
        <View style={s.info}>
          <Text style={[s.videoTitle, !v.title && s.dim]} selectable>
            {v.title || v.id}
          </Text>
          <Text style={ui.sub}>
            Đăng {dateTime(v.publishedAt)}
            {i?.durationSec != null ? ` · dài ${duration(i.durationSec)}` : ''}
          </Text>
          <Pill text={st.text} tone={st.tone} small />
        </View>
      </View>
      <View style={s.grid}>
        <Metric label="Thu nhập" value={money(v.rewards, currency)} />
        <Metric label="RPM" value={rpm != null ? money(rpm, currency, 4) : '—'} />
      </View>
      <View style={s.grid}>
        <Metric label="Lượt xem" value={compactNumber(n.views)} full={n.views} />
        <Metric label="Lượt tim" value={compactNumber(n.likes)} full={n.likes} />
        <Metric label="Bình luận" value={compactNumber(n.comments)} full={n.comments} />
      </View>
      <View style={s.grid}>
        <Metric label="Chia sẻ" value={compactNumber(i?.shares)} full={i?.shares} />
        <Metric label="Lượt lưu" value={compactNumber(i?.saves)} full={i?.saves} />
        <Metric label="Follow mới" value={compactNumber(i?.newFollowers)} full={i?.newFollowers} />
      </View>
    </View>
  );
}

function Metric({ label, value, full }: { label: string; value: string; full?: number }) {
  return (
    <View style={s.metric} accessible accessibilityLabel={`${label}: ${full != null ? fullNumber(full) : value}`}>
      <Text style={ui.label} numberOfLines={1}>
        {label}
      </Text>
      <Text style={s.value} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </View>
  );
}

/** Trạng thái đọc số liệu: đang đọc / lỗi + Thử lại / lúc cập nhật + Tải lại */
function LoadState({ v, accountId }: { v: VideoStat; accountId: string }) {
  const fetching = useTiktok((st) => st.videoFetch);
  const error = useTiktok((st) => st.videoInsightError[v.id]);
  const loading = fetching?.video === v.id;
  const otherLoading = !!fetching && !loading;
  const load = () => useTiktok.getState().loadVideoInsight(accountId, v.id);

  if (loading) {
    return (
      <View style={s.stateRow}>
        <ActivityIndicator size="small" color={C.text3} />
        <Text style={[ui.hint, s.flex]}>
          {fetching?.page ? 'Đang mở trang phân tích video trên TikTok Studio…' : 'Đang đọc số liệu video từ TikTok Studio…'}
        </Text>
      </View>
    );
  }
  if (error) {
    return (
      <View style={s.stateCol}>
        <Text style={[ui.hint, s.err]}>{error}</Text>
        <Btn label="Thử lại" small onPress={load} disabled={otherLoading} style={s.btn} />
      </View>
    );
  }
  return (
    <View style={s.stateRow}>
      <Text style={[ui.hint, s.flex]}>
        {v.insight ? `Số liệu chi tiết cập nhật ${ago(v.insightAt)}` : otherLoading ? 'Đang đọc video khác…' : 'Chưa có số liệu chi tiết'}
      </Text>
      <Btn label={v.insight ? 'Tải lại' : 'Tải'} small onPress={load} disabled={otherLoading} />
    </View>
  );
}

function InsightCards({ insight: i, currency }: { insight: VideoInsight; currency: string }) {
  const today = dateKey(Date.now());
  const sum = (days: { value: number | null }[]) => days.reduce((t, d) => t + (d.value ?? 0), 0);
  const hasWatch = i.avgWatchSec != null || i.finishRate != null || i.totalWatchSec != null || !!i.retention?.length;
  return (
    <>
      {i.rewards && (
        <Card title="Thu nhập 7 ngày đầu" right={i.rewards.length ? money(sum(i.rewards), currency) : undefined}>
          {i.rewards.length ? (
            <RecentBars
              days={i.rewards.map((d) => ({ date: d.date, revenue: d.value }))}
              currency={currency}
              today={today}
              short
              showByDefault="max"
              title="Thu nhập theo ngày"
            />
          ) : (
            <Text style={ui.hint}>TikTok không có số thu nhập theo ngày cho video này.</Text>
          )}
        </Card>
      )}
      {!!i.views?.length && (
        <Card title="Lượt xem 7 ngày đầu" right={compactNumber(sum(i.views))}>
          <RecentBars
            days={i.views.map((d) => ({ date: d.date, revenue: d.value }))}
            currency={currency}
            today={today}
            short
            showByDefault="max"
            format={(n) => fullNumber(n)}
            title="Lượt xem theo ngày"
          />
        </Card>
      )}
      {hasWatch && (
        <Card title="Người xem">
          <View style={s.grid}>
            <Metric label="Xem TB" value={duration(i.avgWatchSec)} />
            <Metric label="Xem hết" value={percent(i.finishRate)} />
            <Metric label="Tổng xem" value={duration(i.totalWatchSec)} />
          </View>
          {!!i.retention?.length && <Retention points={i.retention} durationSec={i.durationSec} />}
        </Card>
      )}
      {!!i.traffic?.length && (
        <Card title="Nguồn lượt xem">
          <ShareBars items={i.traffic.map((t) => ({ ...t, key: TRAFFIC[t.key] ?? t.key }))} />
        </Card>
      )}
      {i.searchTerms && (
        <Card title="Từ khoá tìm kiếm">
          {i.searchTerms.length ? (
            <ShareBars items={i.searchTerms} />
          ) : (
            <Text style={ui.hint}>Chưa có ai tìm tới video này bằng tìm kiếm.</Text>
          )}
        </Card>
      )}
    </>
  );
}

function Card({ title, right, children }: { title: string; right?: string; children: React.ReactNode }) {
  return (
    <View style={s.card}>
      <View style={s.row}>
        <Text style={ui.label}>{title}</Text>
        {right != null && <Text style={ui.muted}>{right}</Text>}
      </View>
      {children}
    </View>
  );
}

/** Thanh tỉ lệ: nguồn lượt xem, từ khoá tìm kiếm */
function ShareBars({ items }: { items: VideoShare[] }) {
  return (
    <View style={s.shares}>
      {items.map((x) => (
        <View key={x.key} style={s.shareRow} accessible accessibilityLabel={`${x.key}: ${percent(x.share)}`}>
          <Text style={s.shareKey} numberOfLines={1}>
            {x.key}
          </Text>
          <View style={s.shareTrack}>
            <View style={[s.shareFill, { width: `${Math.max(x.share > 0 ? 1.5 : 0, x.share * 100)}%` }]} />
          </View>
          <Text style={s.sharePct}>{percent(x.share)}</Text>
        </View>
      ))}
    </View>
  );
}

const RET_H = 110;

/** Đường giữ chân người xem: % người xem còn ở lại theo giây */
function Retention({ points, durationSec }: { points: { sec: number; rate: number }[]; durationSec?: number }) {
  const [w, setW] = useState(0);
  const end = Math.max(points[points.length - 1].sec, durationSec ?? 0) || 1;
  const at = (sec: number) => [...points].reverse().find((p) => p.sec <= sec)?.rate;
  const xy = points.map((p) => [(p.sec / end) * w, (1 - p.rate) * RET_H] as const);
  const line = xy.map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const area = `${line} L${xy[xy.length - 1][0].toFixed(1)} ${RET_H} L0 ${RET_H} Z`;
  const marks: [string, number | undefined][] = [
    ['Sau 3 giây', at(3)],
    ['Giữa video', at(end / 2)],
    ['Tới cuối', points[points.length - 1].rate],
  ];
  return (
    <View style={s.ret}>
      <Text style={ui.label}>Giữ chân người xem</Text>
      <View
        style={s.retChart}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`Giữ chân người xem. ${marks.map(([l, r]) => `${l}: ${percent(r)}`).join(', ')}`}>
        {w > 0 && (
          <Svg width={w} height={RET_H}>
            {[0, 0.5, 1].map((g) => (
              <Line key={g} x1={0} x2={w} y1={g * RET_H} y2={g * RET_H} stroke={C.line2} strokeWidth={1} strokeDasharray={g === 1 ? undefined : '3 4'} />
            ))}
            <Path d={area} fill={C.accentSoft} />
            <Path d={line} stroke={C.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />
          </Svg>
        )}
        <Text style={[s.retAxis, s.retTop]}>100%</Text>
        <Text style={[s.retAxis, s.retMid]}>50%</Text>
      </View>
      <View style={s.row}>
        <Text style={ui.sub}>0 giây</Text>
        <Text style={ui.sub}>{duration(end)}</Text>
      </View>
      <View style={s.retMarks}>
        {marks.map(([l, r]) => (
          <Text key={l} style={ui.muted}>
            {l}: <Text style={s.strong}>{percent(r)}</Text>
          </Text>
        ))}
      </View>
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
  stateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 },
  stateCol: { gap: 8, paddingHorizontal: 2 },
  flex: { flex: 1 },
  err: { color: C.err },
  btn: { alignSelf: 'flex-start' },
  strong: { color: C.text, fontWeight: '600' },
  shares: { gap: 8 },
  shareRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  shareKey: { width: 110, color: C.text2, fontSize: 13 },
  shareTrack: { flex: 1, height: 8, borderRadius: 4, backgroundColor: C.bg4, overflow: 'hidden' },
  shareFill: { height: 8, borderRadius: 4, backgroundColor: C.accent },
  sharePct: { width: 48, textAlign: 'right', color: C.text, fontSize: 13, fontVariant: ['tabular-nums'] },
  ret: { gap: 6, marginTop: 4 },
  retChart: { height: RET_H, marginTop: 4 },
  retAxis: { position: 'absolute', right: 0, fontSize: 10, color: C.text3 },
  retTop: { top: 2 },
  retMid: { top: RET_H / 2 + 2 },
  retMarks: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
});
