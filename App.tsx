/**
 * Bản thử nghiệm (spike): 1 tài khoản TikTok, đăng nhập trong WebView rồi đọc số liệu Creator Rewards
 * từ trang Monetization của TikTok Studio – dùng chung parser/metrics với bản desktop (MyEditor).
 */
import 'react-native-url-polyfill/auto';
import React, { useMemo, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { computeStats, dateKey, mergeParsed, monthKey, type ChannelData } from './src/core';
import { LoginModal } from './src/tiktok/LoginModal';
import { StudioRefresher, type RefreshResult } from './src/tiktok/StudioRefresher';

const money = (n: number | null | undefined, cur = 'USD', digits = 2) =>
  n == null ? '—' : `${n.toFixed(digits)} ${cur === 'USD' ? 'US$' : cur}`;
const compact = (n: number | null) =>
  n == null ? '—' : n >= 1e6 ? `${(n / 1e6).toFixed(1)} Tr` : n >= 1e3 ? `${(n / 1e3).toFixed(1)} N` : String(n);
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export default function App() {
  const [login, setLogin] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [step, setStep] = useState('');
  const [data, setData] = useState<ChannelData | undefined>();
  const [who, setWho] = useState<string>('');
  const [log, setLog] = useState<string>('');

  const stats = useMemo(() => (data ? computeStats(data, monthKey()) : null), [data]);
  const today = dateKey(Date.now());

  const onDone = (r: RefreshResult) => {
    setRefreshing(false);
    setStep('');
    if (r.kind === 'ok') {
      setData((prev) => mergeParsed(prev, r.parsed));
      if (r.parsed.username) setWho(`@${r.parsed.username}${r.parsed.nickname ? ` · ${r.parsed.nickname}` : ''}`);
      setLog(
        `Xong sau ${(r.ms / 1000).toFixed(1)}s · ${r.responses} response · ${r.parsed.daily.length} ngày doanh thu · ` +
          `${r.parsed.views?.length ?? 0} ngày view · ${r.parsed.punished?.length ?? '?'} video bị loại`,
      );
    } else if (r.kind === 'expired') {
      setLog('Chưa đăng nhập hoặc hết phiên – bấm "Đăng nhập"');
    } else {
      setLog(`Lỗi: ${r.message} (${(r.ms / 1000).toFixed(1)}s)`);
    }
  };

  const cur = stats?.currency ?? 'USD';
  const max = Math.max(0, ...(stats?.recent ?? []).map((d) => d.revenue ?? 0));

  return (
    <SafeAreaView style={s.root}>
      <StatusBar barStyle="light-content" />
      <ScrollView contentContainerStyle={s.content}>
        <Text style={s.h1}>TikTok · Creator Rewards</Text>
        <Text style={s.muted}>{who || 'Bản thử nghiệm – 1 tài khoản'}</Text>

        <View style={s.row}>
          <Pressable style={s.btn} onPress={() => setLogin(true)}>
            <Text style={s.btnText}>Đăng nhập</Text>
          </Pressable>
          <Pressable
            style={[s.btn, s.primary, refreshing && s.disabled]}
            disabled={refreshing}
            onPress={() => {
              setLog('');
              setRefreshing(true);
            }}>
            <Text style={[s.btnText, s.primaryText]}>{refreshing ? 'Đang làm mới…' : 'Làm mới'}</Text>
          </Pressable>
        </View>
        {!!step && <Text style={s.muted}>{step}</Text>}
        {!!log && <Text style={s.log}>{log}</Text>}

        {stats && (
          <>
            <View style={s.card}>
              <Text style={s.label}>5 ngày gần nhất · tổng {money(stats.recentTotal, cur)}</Text>
              <View style={s.bars}>
                {stats.recent.map((d) => (
                  <View key={d.date} style={s.barCol}>
                    <View style={s.barTrack}>
                      {d.revenue == null ? (
                        <View style={[s.bar, s.missing]} />
                      ) : (
                        <View style={[s.bar, { height: max > 0 ? Math.max(4, (d.revenue / max) * 60) : 2 }, d.revenue === 0 && s.zero]} />
                      )}
                    </View>
                    <Text style={s.day}>{d.date === today ? 'Hôm nay' : dm(d.date)}</Text>
                  </View>
                ))}
              </View>
            </View>
            <View style={s.grid}>
              <Tile label="Tháng này" value={money(stats.monthRevenue, cur)} sub={`${stats.monthDays} ngày có số liệu`} />
              <Tile label="RPM 30 ngày" value={money(stats.rpm, cur, 4)} sub="Theo tổng view" />
              <Tile label="View 30 ngày" value={compact(stats.views30d)} sub={stats.viewsTo ? `Đến ${dm(stats.viewsTo)}` : 'Chưa có'} />
              <Tile label="Video lỗi 30 ngày" value={String(stats.disqualified30d.length)} sub={programText(stats.program?.status)} />
            </View>
          </>
        )}
      </ScrollView>

      {refreshing && <StudioRefresher onDone={onDone} onStep={setStep} />}
      <LoginModal
        visible={login}
        onClose={(ok) => {
          setLogin(false);
          if (ok) setRefreshing(true);
        }}
      />
    </SafeAreaView>
  );
}

function programText(st?: string) {
  if (st === 'active') return 'Creator Rewards: đang hoạt động';
  if (st === 'restricted') return 'Creator Rewards: bị hạn chế';
  if (st === 'ineligible') return 'Creator Rewards: không đủ điều kiện';
  if (st === 'can_apply') return 'Creator Rewards: có thể đăng ký';
  return 'Creator Rewards: chưa rõ';
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <View style={s.tile}>
      <Text style={s.label}>{label}</Text>
      <Text style={s.value}>{value}</Text>
      <Text style={s.sub}>{sub}</Text>
    </View>
  );
}

const C = { bg: '#0f1012', card: '#1d1f23', line: '#363a43', text: '#e9eaee', text2: '#a4a8b3', text3: '#6d727e', accent: '#ff3b6b' };
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  content: { padding: 16, gap: 12 },
  h1: { color: C.text, fontSize: 20, fontWeight: '700' },
  muted: { color: C.text2, fontSize: 13 },
  log: { color: C.text3, fontSize: 12 },
  row: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 10, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  btnText: { color: C.text, fontWeight: '600' },
  primary: { backgroundColor: C.accent, borderColor: C.accent },
  primaryText: { color: '#fff' },
  disabled: { opacity: 0.5 },
  card: { backgroundColor: C.card, borderRadius: 12, padding: 14, gap: 10 },
  label: { color: C.text3, fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.4 },
  bars: { flexDirection: 'row', gap: 2 },
  barCol: { flex: 1, alignItems: 'center', gap: 6 },
  barTrack: { height: 64, width: '100%', justifyContent: 'flex-end', alignItems: 'center', borderBottomWidth: 1, borderColor: C.line },
  bar: { width: 22, backgroundColor: C.accent, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  zero: { height: 2, backgroundColor: C.line },
  missing: { height: 60, backgroundColor: 'transparent', borderWidth: 1, borderStyle: 'dashed', borderColor: C.line, borderBottomWidth: 0 },
  day: { color: C.text3, fontSize: 11 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48%', flexGrow: 1, backgroundColor: C.card, borderRadius: 12, padding: 12, gap: 3 },
  value: { color: C.text, fontSize: 18, fontWeight: '700' },
  sub: { color: C.text3, fontSize: 11 },
});
