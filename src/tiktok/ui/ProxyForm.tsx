import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import type { ProxyCheck, TiktokProxy } from '../../core';
import {
  checkSummary,
  draftError,
  nativeConfigOfDraft,
  parseProxyLine,
  typeLabel,
  type ProxyDraft,
  type ProxyType,
} from '../proxy';
import { ProxyProbe } from '../ProxyProbe';
import { newId, useTiktok } from '../store';
import { Btn, C, RADIUS, RADIUS_SM, ui } from './theme';

// SOCKS5 mặc định: WebView của iOS không đăng nhập được proxy HTTP có mật khẩu (thử trên iOS 17), SOCKS5 thì được
const EMPTY: ProxyDraft = { type: 'socks5', host: '', port: '', username: '', password: '' };
const TYPES: ProxyType[] = ['socks5', 'http'];

/** Khoá so sánh: kết quả kiểm tra chỉ còn đúng khi chưa sửa thông tin proxy */
const keyOf = (d: ProxyDraft) => JSON.stringify([d.type, d.host.trim(), d.port.trim(), d.username.trim(), d.password]);

/**
 * Thêm / sửa proxy (giống "Cấu hình proxy" của các trình duyệt nhiều hồ sơ): loại, máy chủ, cổng, tài khoản,
 * mật khẩu + "Phát hiện proxy". Lưu xong, proxy hiện trong danh sách với nút "+ Tài khoản".
 */
export function ProxyForm({
  visible,
  proxy,
  onClose,
  onSaved,
  onAddDirect,
}: {
  visible: boolean;
  /** Có → sửa proxy này; không → thêm mới */
  proxy?: TiktokProxy;
  onClose: () => void;
  onSaved: (id: string, isNew: boolean) => void;
  /** Thêm tài khoản không dùng proxy */
  onAddDirect?: () => void;
}) {
  const editing = !!proxy;
  const [id, setId] = useState('');
  const [draft, setDraft] = useState<ProxyDraft>(EMPTY);
  const [label, setLabel] = useState('');
  const [quick, setQuick] = useState('');
  const [quickOk, setQuickOk] = useState<boolean | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [probe, setProbe] = useState(0);
  const [check, setCheck] = useState<{ key: string; result: ProxyCheck } | null>(null);
  const [saving, setSaving] = useState(false);

  // Mỗi lần mở: nạp proxy đang sửa, hoặc form trống với mã proxy mới
  useEffect(() => {
    if (!visible) return;
    setId(proxy?.id ?? newId());
    setDraft(
      proxy
        ? { type: proxy.type, host: proxy.host, port: String(proxy.port), username: proxy.username ?? '', password: '' }
        : EMPTY,
    );
    setLabel(proxy?.label ?? '');
    setQuick('');
    setQuickOk(null);
    setShowPass(false);
    setProbe(0);
    setCheck(null);
    setSaving(false);
  }, [visible, proxy]);

  const checking = probe > 0;
  const err = draftError(draft);
  const fresh = check && check.key === keyOf(draft) ? check.result : null;
  const set = (patch: Partial<ProxyDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const httpAuth = draft.type === 'http' && !!draft.username.trim();

  const onQuick = (text: string) => {
    setQuick(text);
    const p = parseProxyLine(text);
    setQuickOk(text.trim() ? !!p : null);
    if (p) setDraft((d) => ({ ...d, ...p, username: p.username ?? '', password: p.password ?? '' }));
  };

  const runCheck = () => {
    if (err) {
      Alert.alert('Thiếu thông tin', err);
      return;
    }
    setCheck(null);
    setProbe((n) => n + 1);
  };

  const onProbeDone = (r: ProxyCheck) => {
    setCheck({ key: keyOf(draft), result: r });
    setProbe(0);
  };

  const save = async (result: ProxyCheck | null) => {
    setSaving(true);
    try {
      const username = draft.username.trim();
      const saved = await useTiktok.getState().saveProxy(
        {
          id,
          type: draft.type,
          host: draft.host.trim(),
          port: Number(draft.port),
          username: username || undefined,
          label: label.trim().slice(0, 80) || undefined,
          check: result ?? (editing && proxy && keyOf(draft) === keyOfProxy(proxy) ? proxy.check : undefined),
        },
        // Sửa mà để trống mật khẩu → giữ mật khẩu cũ
        draft.password || !editing || !proxy?.hasPassword ? draft.password : undefined,
      );
      onSaved(saved, !editing);
    } catch (e) {
      Alert.alert('Không lưu được proxy', e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const onSave = () => {
    if (err) {
      Alert.alert('Thiếu thông tin', err);
      return;
    }
    // Proxy đang có tài khoản: đổi điểm kết nối (hoặc kiểm tra ra IP khác) = đổi IP của các tài khoản đó
    const used = editing && proxy ? (useTiktok.getState().state?.accounts ?? []).filter((a) => a.proxyId === proxy.id).length : 0;
    const endpointChanged = !!proxy && endpointOf(draft) !== endpointOf(proxyDraftOf(proxy));
    const oldIp = proxy?.check?.ok ? proxy.check.ip : undefined;
    const ipChanged = !!oldIp && !!fresh?.ok && !!fresh.ip && fresh.ip !== oldIp;
    if (used > 0 && (endpointChanged || ipChanged)) {
      Alert.alert(
        'Đổi IP của tài khoản?',
        `Proxy này đang dùng cho ${used} tài khoản. ${
          ipChanged ? `IP sẽ đổi từ ${oldIp} sang ${fresh?.ip}.` : 'Đổi loại, máy chủ, cổng hoặc tài khoản proxy thường làm đổi IP.'
        }\n\nTikTok sẽ thấy ${used > 1 ? 'các tài khoản này' : 'tài khoản này'} vào từ IP khác lúc đăng nhập – có thể bị bắt xác minh hoặc đăng xuất. Chỉ nên đổi khi proxy cũ không dùng được nữa.`,
        [
          { text: 'Huỷ', style: 'cancel' },
          { text: 'Vẫn đổi', style: 'destructive', onPress: confirmSave },
        ],
      );
      return;
    }
    confirmSave();
  };

  const confirmSave = () => {
    if (fresh?.ok) {
      save(fresh);
      return;
    }
    Alert.alert(
      fresh ? 'Proxy chưa hoạt động' : 'Chưa phát hiện proxy',
      fresh
        ? `${checkSummary(fresh)}\n\nVẫn lưu proxy này?`
        : 'Nên bấm "Phát hiện proxy" để chắc proxy chạy được trước khi đăng nhập TikTok qua nó.',
      [
        { text: 'Huỷ', style: 'cancel' },
        ...(fresh ? [] : [{ text: 'Phát hiện proxy', onPress: runCheck }]),
        { text: 'Vẫn lưu', onPress: () => save(fresh) },
      ],
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <View style={s.head}>
          <Btn label="Huỷ" small kind="ghost" onPress={onClose} />
          <Text style={s.title}>{editing ? 'Sửa proxy' : 'Thêm proxy'}</Text>
          <Btn label={saving ? 'Đang lưu…' : 'Lưu'} small kind="primary" disabled={saving || checking} onPress={onSave} />
        </View>

        <KeyboardAvoidingView behavior="padding" style={s.flex}>
          <ScrollView contentContainerStyle={s.body} keyboardShouldPersistTaps="handled">
            {!editing && (
              <View style={s.quick}>
                <Text style={s.quickLabel}>Dán nhanh</Text>
                <Input
                  value={quick}
                  onChangeText={onQuick}
                  placeholder="host:port:user:pass  hoặc  user:pass@host:port"
                  autoFocus
                />
                {quickOk != null && (
                  <Text style={[ui.sub, quickOk ? s.okText : s.errText]}>
                    {quickOk ? '✓ Đã điền các ô bên dưới' : 'Không đọc được – nhập từng ô bên dưới'}
                  </Text>
                )}
              </View>
            )}

            <Field label="Loại proxy">
              <View style={s.segment}>
                {TYPES.map((t) => (
                  <Pressable
                    key={t}
                    onPress={() => set({ type: t })}
                    style={[s.segBtn, draft.type === t && s.segOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: draft.type === t }}>
                    <Text style={[s.segText, draft.type === t && s.segTextOn]}>{typeLabel(t)}</Text>
                  </Pressable>
                ))}
              </View>
              {httpAuth && (
                <Text style={[ui.sub, s.warnText]}>
                  WebView của iOS không đăng nhập được proxy HTTP có mật khẩu. Nên chọn SOCKS5 (đa số nhà bán proxy hỗ trợ cả
                  hai, thường cùng thông tin).
                </Text>
              )}
            </Field>

            <Field label="Máy chủ proxy" required>
              <Input value={draft.host} onChangeText={(host) => set({ host })} placeholder="vd. 145.223.40.253" keyboardType="url" />
            </Field>
            <Field label="Cổng giao thức" required>
              <Input value={draft.port} onChangeText={(port) => set({ port })} placeholder="vd. 5823" keyboardType="number-pad" />
            </Field>
            <Field label="Tài khoản ủy quyền">
              <Input value={draft.username} onChangeText={(username) => set({ username })} placeholder="Để trống nếu proxy không cần" />
            </Field>
            <Field label="Mật khẩu ủy quyền">
              <View style={s.passRow}>
                <Input
                  style={s.flex}
                  value={draft.password}
                  onChangeText={(password) => set({ password })}
                  placeholder={editing && proxy?.hasPassword ? 'Để trống = giữ mật khẩu cũ' : ''}
                  secureTextEntry={!showPass}
                  textContentType="none"
                />
                <Btn small label={showPass ? 'Ẩn' : 'Hiện'} onPress={() => setShowPass((v) => !v)} />
              </View>
            </Field>
            <Field label="Tên gợi nhớ">
              <Input value={label} onChangeText={setLabel} placeholder="Không bắt buộc, vd. Proxy VN 1" autoCapitalize="sentences" />
            </Field>

            <Btn
              label={checking ? 'Đang phát hiện proxy…' : 'Phát hiện proxy'}
              disabled={checking}
              onPress={runCheck}
              style={s.checkBtn}
            />
            {checking && (
              <View style={[s.result, s.resultIdle]}>
                <ActivityIndicator size="small" color={C.text2} />
                <Text style={s.resultText}>Đang mở trang xem IP qua proxy (giống cách TikTok Studio sẽ đi qua)…</Text>
              </View>
            )}
            {!checking && check && (
              <View style={[s.result, check.result.ok ? s.resultOk : s.resultErr]}>
                <Text style={[s.resultIcon, check.result.ok ? s.okText : s.errText]}>{check.result.ok ? '✓' : '✕'}</Text>
                <View style={s.flex}>
                  <Text style={[s.resultText, check.result.ok ? s.okText : s.errText]}>
                    {check.result.ok ? 'Proxy hoạt động' : 'Proxy không hoạt động'}
                  </Text>
                  <Text style={s.resultText}>{checkSummary(check.result)}</Text>
                  {!fresh && <Text style={ui.sub}>Bạn đã sửa thông tin sau lần kiểm tra này.</Text>}
                  {!check.result.ok && httpAuth && (
                    <Btn
                      small
                      label="Chuyển sang SOCKS5 và thử lại"
                      style={s.retry}
                      onPress={() => {
                        set({ type: 'socks5' });
                        setCheck(null);
                        setProbe((n) => n + 1);
                      }}
                    />
                  )}
                </View>
              </View>
            )}

            <Text style={[ui.hint, s.note]}>
              Mỗi tài khoản TikTok thêm vào proxy này sẽ đăng nhập và làm mới qua IP của proxy (kể cả tải avatar). Nếu proxy
              lỗi, app dừng lại chứ không tự chuyển sang mạng thật. Mật khẩu proxy chỉ lưu trong Keychain của máy này.
            </Text>

            {!editing && onAddDirect && (
              <Pressable onPress={onAddDirect} hitSlop={8} style={s.direct} accessibilityRole="button">
                <Text style={s.directText}>Thêm tài khoản không dùng proxy (mạng hiện tại) ›</Text>
              </Pressable>
            )}
          </ScrollView>
        </KeyboardAvoidingView>

        {checking && <ProxyProbe key={probe} proxyId={id} config={nativeConfigOfDraft(draft, id, editing)} onDone={onProbeDone} />}
      </SafeAreaView>
    </Modal>
  );
}

const keyOfProxy = (p: TiktokProxy) =>
  keyOf({ type: p.type, host: p.host, port: String(p.port), username: p.username ?? '', password: '' });

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <View style={s.field}>
      <Text style={s.fieldLabel}>
        {required && <Text style={s.req}>* </Text>}
        {label}
      </Text>
      {children}
    </View>
  );
}

function Input({ style, ...props }: TextInputProps) {
  return (
    <TextInput
      placeholderTextColor={C.text3}
      autoCapitalize="none"
      autoCorrect={false}
      spellCheck={false}
      style={[s.input, style]}
      {...props}
    />
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  flex: { flex: 1 },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: C.line,
  },
  title: { flex: 1, textAlign: 'center', color: C.text, fontSize: 16, fontWeight: '700' },
  body: { padding: 16, gap: 14, paddingBottom: 48 },
  quick: {
    gap: 6,
    padding: 12,
    backgroundColor: C.bg2,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: RADIUS,
  },
  quickLabel: { color: C.text2, fontSize: 12.5, fontWeight: '600' },
  field: { gap: 6 },
  fieldLabel: { color: C.text2, fontSize: 13, fontWeight: '600' },
  req: { color: C.err },
  input: {
    height: 42,
    paddingHorizontal: 12,
    borderRadius: RADIUS_SM,
    borderWidth: 1,
    borderColor: C.line2,
    backgroundColor: C.bg3,
    color: C.text,
    fontSize: 15,
  },
  passRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  segment: { flexDirection: 'row', backgroundColor: C.bg3, borderRadius: RADIUS_SM, borderWidth: 1, borderColor: C.line2, padding: 3 },
  segBtn: { flex: 1, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 5 },
  segOn: { backgroundColor: C.bg4 },
  segText: { color: C.text3, fontSize: 13.5, fontWeight: '600' },
  segTextOn: { color: C.text },
  checkBtn: { marginTop: 4, borderColor: C.accent },
  result: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: 12, borderRadius: RADIUS, borderWidth: 1 },
  resultIdle: { alignItems: 'center', backgroundColor: C.bg2, borderColor: C.line },
  resultOk: { backgroundColor: 'rgba(52, 211, 153, 0.08)', borderColor: 'rgba(52, 211, 153, 0.35)' },
  resultErr: { backgroundColor: 'rgba(248, 113, 113, 0.08)', borderColor: 'rgba(248, 113, 113, 0.35)' },
  resultIcon: { fontSize: 16, fontWeight: '700' },
  resultText: { flexShrink: 1, color: C.text2, fontSize: 13, lineHeight: 18 },
  okText: { color: C.ok },
  warnText: { color: C.warn, lineHeight: 16 },
  retry: { alignSelf: 'flex-start', marginTop: 8 },
  errText: { color: C.err },
  note: { marginTop: 2 },
  direct: { alignSelf: 'center', paddingVertical: 6 },
  directText: { color: C.text2, fontSize: 13, textDecorationLine: 'underline' },
});

/** Điểm kết nối của proxy (đổi bất kỳ phần nào thường là đổi IP – nhiều nhà bán mã hoá phiên/IP trong tài khoản proxy) */
const endpointOf = (d: ProxyDraft) => JSON.stringify([d.type, d.host.trim().toLowerCase(), d.port.trim(), d.username.trim()]);
const proxyDraftOf = (p: TiktokProxy): ProxyDraft => ({
  type: p.type,
  host: p.host,
  port: String(p.port),
  username: p.username ?? '',
  password: '',
});
