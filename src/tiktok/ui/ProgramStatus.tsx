import React from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { dateKey, type ProgramStatus as Program } from '../../core';
import { dateTime, shortDate } from '../format';
import { C, Pill, type Tone } from './theme';

/** TikTok loại tài khoản khỏi Creator Rewards khi có 5 video vi phạm tính nguyên bản trong 30 ngày */
export const VIOLATION_LIMIT = 5;

const day = (t: number) => shortDate(dateKey(t));

/** Giống describe() ở bản desktop; `title` (tooltip ở desktop) hiện khi chạm vào nhãn */
export function describe(p: Program | undefined): { text: string; tone: Tone; title: string } {
  const checked = p ? `Kiểm tra lúc ${dateTime(p.checkedAt)}` : '';
  if (!p) return { text: 'Chưa rõ', tone: '', title: 'Chưa đọc được trạng thái chương trình – bấm Làm mới' };
  const req = p.totalRequirements ? ` · đạt ${p.requirementsMet ?? 0}/${p.totalRequirements} điều kiện` : '';
  switch (p.status) {
    case 'active':
      return { text: 'Đang hoạt động', tone: 'ok', title: checked };
    case 'restricted':
    case 'ineligible':
      return p.rejoinAt
        ? { text: `Bị loại có thời hạn · tham gia lại từ ${day(p.rejoinAt)}`, tone: 'err', title: checked }
        : {
            text: `${p.status === 'restricted' ? 'Bị loại / bị hạn chế' : 'Không đủ điều kiện'}${req}`,
            tone: 'err',
            title: `TikTok Studio bản web không cho biết ngày được tham gia lại. Xem chi tiết trong app TikTok › Creator Rewards.\n\n${checked}`,
          };
    case 'can_apply':
      return p.rejoinAt
        ? { text: `Bị loại có thời hạn · tham gia lại từ ${day(p.rejoinAt)}`, tone: 'warn', title: checked }
        : { text: 'Chưa tham gia · có thể đăng ký (lại)', tone: 'warn', title: checked };
    default:
      return { text: 'Không thấy chương trình', tone: '', title: `Studio không liệt kê Creator Rewards cho tài khoản này.\n\n${checked}` };
  }
}

/** Mức cảnh báo theo số video bị loại 30 ngày (sắp chạm giới hạn 5 thì đỏ) */
export const violationLevel = (n: number | null): Tone =>
  n == null ? '' : n >= VIOLATION_LIMIT - 1 ? 'err' : n >= VIOLATION_LIMIT - 2 ? 'warn' : '';

/** Dòng gọn cho màn danh sách: nhãn trạng thái + "x/5 video bị loại" (nếu có) */
export function ProgramStatusCompact({ program, violations30d }: { program?: Program; violations30d: number | null }) {
  const d = describe(program);
  const level = violationLevel(violations30d);
  return (
    <View style={s.compact}>
      <Pill text={d.text} tone={d.tone} small />
      {violations30d != null && violations30d > 0 && (
        <Text style={[s.violationsSmall, level === 'warn' && s.warn, level === 'err' && s.err]} numberOfLines={1}>
          {violations30d}/{VIOLATION_LIMIT} video bị loại
        </Text>
      )}
    </View>
  );
}

export function ProgramStatusRow({ program, violations30d }: { program?: Program; violations30d: number | null }) {
  const d = describe(program);
  const level = violationLevel(violations30d);
  return (
    <View style={s.row}>
      <Text style={s.name}>Creator Rewards</Text>
      <Pill text={d.text} tone={d.tone} onPress={d.title ? () => Alert.alert('Creator Rewards', `${d.text}\n\n${d.title}`) : undefined} />
      {program?.status === 'active' && violations30d != null && violations30d > 0 && (
        <Text
          style={[s.violations, level === 'warn' && s.warn, level === 'err' && s.err]}
          onPress={() =>
            Alert.alert(
              'Video bị loại',
              `TikTok loại tài khoản khỏi chương trình khi có ${VIOLATION_LIMIT} video vi phạm tính nguyên bản trong 30 ngày. Số này đếm mọi video bị loại trong 30 ngày (mọi lý do).`,
            )
          }>
          {violations30d}/{VIOLATION_LIMIT} video bị loại trong 30 ngày
        </Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontSize: 12, color: C.text3 },
  violations: { fontSize: 12, color: C.text2 },
  compact: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  violationsSmall: { fontSize: 11.5, color: C.text2 },
  warn: { color: C.warn },
  err: { color: C.err, fontWeight: '600' },
});
