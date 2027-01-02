import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';
import { create } from 'zustand';
import {
  ChannelDataSchema,
  mergeParsed,
  monthKey,
  videosToCheck,
  setVideoInsight,
  TiktokStateSchema,
  type ParsedStudio,
  type ProxyCheck,
  type TiktokProxy,
  type TiktokState,
} from '../core';
import { avatarKeyOf, downloadAvatar, imageIdOf, pickAvatar } from './avatar';
import { applyProxy, hasSession, multiAccountSupported, removeStore, setProxyPassword, storeIdOf } from './native';
import { nativeConfigOf } from './proxy';
import { displayOrder } from './order';
import { planRefetch, type RefetchPlan } from './refetch';
import { downloadThumb, downloadThumbFile, pruneThumbs, runPool, THUMB_PARALLEL, thumbFileOf, thumbsToFetch, videoThumbsToFetch } from './thumbs';
import type { RefreshResult } from './StudioRefresher';
import { fetchVideoInsightDirect, rememberInsightParams } from './insight';
import { forgetStudioCache } from './studioCache';
import { checkPendingVideos } from './earlyCheck';
import { refreshDirect, rememberStudioTemplates } from './studioDirect';
import type { VideoInsightResult } from './VideoInsightFetcher';

/**
 * Bản mobile của renderer/store/tiktok.ts + main/tiktok/ipc.ts (desktop): danh sách tài khoản, số liệu,
 * hàng đợi làm mới. State lưu trong AsyncStorage (không có cookie hay mật khẩu – cookie nằm trong kho
 * WebView riêng của từng tài khoản, xem native.ts).
 */

/** Số tài khoản làm mới cùng lúc (mỗi WebView Studio tốn vài trăm MB RAM) */
export const MAX_PARALLEL = 3;

const KEY = 'tiktok:state:v1';
/** Bản thử nghiệm 1 tài khoản trước đây */
const OLD_KEY = 'tiktok:cache:v1';

const DEFAULT_LABEL = /^(Kênh \d+|Tài khoản mới)$/;
const NO_DATA = 'Không đọc được số liệu Creator Rewards từ TikTok Studio. Thử Làm mới lại, hoặc bấm Mở Studio xem trang Monetization có số liệu không.';
const EXPIRED = 'Hết phiên đăng nhập – bấm "Đăng nhập lại"';
const BUSY_MSG = 'Tài khoản này đang mở Studio hoặc đang làm mới';
/** Tài khoản đang tải ảnh bìa video bị loại (mỗi tài khoản một lượt) */
const thumbsRunning = new Set<string>();
/** Tài khoản đang tải ảnh bìa cho danh sách video theo tháng */
const videoThumbsRunning = new Set<string>();
/** Video đã đọc ngầm trạng thái (checkVideoStatuses) → lúc đọc; không đọc lại trong STATUS_RETRY_MS (TikTok có thể không trả kết quả) */
const statusTried = new Map<string, number>();
const STATUS_RETRY_MS = 60 * 60_000;
/** Tài khoản đang kiểm tra sớm bài đăng mới (earlyCheck.ts) */
const checksRunning = new Set<string>();
/**
 * Lượt kiểm tra được yêu cầu trong lúc tài khoản đang kiểm tra → chạy khi lượt đang chạy xong (không bỏ qua).
 * null: lượt đầy đủ (videosToCheck); mảng: chỉ các video đó (màn chi tiết).
 */
const checksQueued = new Map<string, string[] | null>();

/** Mã tài khoản: 12 ký tự hex (TiktokIdSchema). Chỉ là mã nội bộ, không cần ngẫu nhiên mật mã. */
const newId = () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join('');

interface TiktokStore {
  state: TiktokState | null;
  month: string;
  /** accountId → mô tả việc đang làm (đang chờ / đang mở Studio / đang đọc trang…) */
  busy: Record<string, string>;
  /** Tài khoản đang có WebView ẩn làm mới – tối đa MAX_PARALLEL cùng lúc */
  active: string[];
  /** Tài khoản đang làm mới → lần này có gọi lại API thông tin kênh / chương trình không (refetch.ts) */
  refetch: Record<string, RefetchPlan>;
  queue: string[];
  /**
   * Tài khoản đang mở trang Monetization Ở NỀN (sau khi đã gọi thẳng và hiện số) để làm mới cookie + tham số – mỗi lần
   * một tài khoản, chỉ khi app rảnh. Không tính là bận: người dùng thao tác với tài khoản này thì dừng (cancelKeep).
   */
  keep: string | null;
  /** Tài khoản đang mở cửa sổ Studio (đăng nhập / xem trực tiếp) */
  studio: string | null;
  /**
   * Đang đọc số liệu chi tiết của một video (mỗi lần một video). Gọi thẳng trước (insight.ts); không được thì
   * page = true → mount VideoInsightFetcher (trang video, đã gắn proxy).
   */
  videoFetch: { id: string; video: string; page: boolean } | null;
  /** videoId → lỗi lần đọc số liệu chi tiết gần nhất (không lưu) */
  videoInsightError: Record<string, string>;
  /** Video đang đọc API thu nhập (kiểm tra sau làm mới / đọc ngầm ở danh sách) → hiện loading ở dòng video (không lưu) */
  checkingVideos: Record<string, true>;
  load(): Promise<void>;
  /** Thêm tài khoản (dùng proxy proxyId, hoặc mạng trực tiếp) rồi mở cửa sổ đăng nhập */
  add(proxyId?: string): void;
  /** Thêm / sửa proxy. password: undefined → giữ mật khẩu cũ. Trả mã proxy, hoặc ném lỗi. */
  saveProxy(p: Omit<TiktokProxy, 'hasPassword'>, password: string | undefined): Promise<string>;
  removeProxy(id: string): void;
  setProxyCheck(id: string, check: ProxyCheck): void;
  /** Đổi vị trí proxy trong danh sách (kéo thả): proxy `id` chuyển tới vị trí `to` */
  moveProxy(id: string, to: number): void;
  rename(id: string, label: string): void;
  remove(id: string): Promise<void>;
  openStudio(id: string): void;
  /** onStudio: lúc đóng, cửa sổ đang ở trang TikTok Studio (đã đăng nhập) */
  closeStudio(onStudio: boolean): Promise<void>;
  refresh(id: string): void;
  /** Làm mới mọi tài khoản đã đăng nhập (chỉ khi người dùng bấm – mở app chỉ hiện số liệu đã lưu) */
  refreshAll(): void;
  setMonth(m: string): void;
  /** StudioRefresher báo đang làm bước nào */
  setStep(id: string, text: string): void;
  /** StudioRefresher xong (gọi đúng một lần cho mỗi lần làm mới) */
  finishRefresh(id: string, r: RefreshResult): Promise<void>;
  /** Trang mở ở nền (keep) xong */
  finishKeep(id: string, r: RefreshResult): void;
  /** Mở màn chi tiết video: đọc số liệu chi tiết (gọi thẳng, không được thì qua trang video) */
  loadVideoInsight(id: string, videoId: string): void;
  /** Xong (gọi đúng một lần cho mỗi lần đọc) */
  finishVideoInsight(r: VideoInsightResult): void;
  /**
   * Danh sách video đang hiện các video "Chờ số liệu" → đọc ngầm API thu nhập của từng video (đủ điều kiện / bị loại,
   * thu nhập, RPM) qua proxy của tài khoản, không cần mở màn chi tiết
   */
  checkVideoStatuses(id: string, videoIds: string[]): void;
}

export { newId };

export const useTiktok = create<TiktokStore>((set, get) => {
  let writing: Promise<unknown> = Promise.resolve();
  const persist = (s: TiktokState) => {
    writing = writing.then(() => AsyncStorage.setItem(KEY, JSON.stringify(s))).catch(() => {});
  };

  /** Sửa state, kiểm tra bằng schema dùng chung với desktop rồi lưu */
  const update = (fn: (s: TiktokState) => TiktokState) => {
    const parsed = TiktokStateSchema.safeParse(fn(get().state ?? TiktokStateSchema.parse({})));
    if (!parsed.success) {
      if (__DEV__) console.warn('[tiktok] state không hợp lệ', parsed.error.issues.slice(0, 3));
      return;
    }
    set({ state: parsed.data });
    persist(parsed.data);
  };

  const setBusy = (id: string, text: string | null) =>
    set((s) => {
      const busy = { ...s.busy };
      if (text) busy[id] = text;
      else delete busy[id];
      return { busy };
    });

  /** Bật / tắt loading của các video đang đọc API thu nhập */
  const markChecking = (ids: string[], on: boolean) =>
    set((s) => {
      const checkingVideos = { ...s.checkingVideos };
      for (const v of ids) {
        if (on) checkingVideos[v] = true;
        else delete checkingVideos[v];
      }
      return { checkingVideos };
    });

  const account = (id: string) => get().state?.accounts.find((a) => a.id === id);

  /**
   * Gắn proxy của tài khoản vào kho WebView của nó (hoặc gỡ proxy nếu dùng mạng trực tiếp).
   * Trả lỗi (chuỗi) nếu không gắn được – khi đó KHÔNG mở WebView, tránh vào TikTok bằng IP thật.
   */
  const prepareNetwork = async (id: string): Promise<string | null> => {
    const acc = account(id);
    if (!acc) return 'Không thấy tài khoản';
    const proxy = acc.proxyId ? get().state?.proxies.find((p) => p.id === acc.proxyId) : undefined;
    if (acc.proxyId && !proxy) return 'Proxy của tài khoản này đã bị xoá – xoá tài khoản rồi thêm lại với proxy khác';
    try {
      await applyProxy(storeIdOf(id), proxy ? nativeConfigOf(proxy) : null);
      return null;
    } catch (e) {
      return `Không gắn được proxy: ${e instanceof Error ? e.message : String(e)}`;
    }
  };

  const setStatus = (id: string, status: 'expired' | 'error', lastError: string) =>
    update((s) => ({
      ...s,
      accounts: s.accounts.map((a) => (a.id === id ? { ...a, status, lastError: lastError.slice(0, 500) } : a)),
    }));

  /** Gộp số liệu vừa đọc vào state (giống apply() trong main/tiktok/ipc.ts) */
  const apply = (id: string, parsed: ParsedStudio) => {
    const found = parsed.daily.length > 0 || (parsed.views?.length ?? 0) > 0 || parsed.punished != null || parsed.program != null;
    update((s) => ({
      ...s,
      accounts: s.accounts.map((a) => {
        if (a.id !== id) return a;
        const username = parsed.username?.slice(0, 80) ?? a.username;
        return {
          ...a,
          username,
          nickname: parsed.nickname?.slice(0, 120) ?? a.nickname,
          userCheckedAt: parsed.username || parsed.nickname ? Date.now() : a.userCheckedAt,
          label: username && DEFAULT_LABEL.test(a.label) ? `@${username}`.slice(0, 80) : a.label,
          status: 'ok' as const,
          lastRefreshAt: found ? Date.now() : a.lastRefreshAt,
          lastError: found ? undefined : NO_DATA,
        };
      }),
      data: found ? { ...s.data, [id]: mergeParsed(s.data[id], parsed) } : s.data,
    }));
  };

  /**
   * Số đọc được giữa chừng khi gọi thẳng (doanh thu, lượt xem, chương trình) → hiện ngay. Chỉ gộp số liệu: trạng thái
   * tài khoản và "cập nhật lúc" chờ cả lần làm mới xong (apply).
   */
  const applyPartial = (id: string, parsed: ParsedStudio) => {
    if (!account(id) || (!parsed.daily.length && !parsed.views?.length && !parsed.program)) return;
    update((s) => ({ ...s, data: { ...s.data, [id]: mergeParsed(s.data[id], parsed) } }));
    if (parsed.daily.length) setBusy(id, 'Đang đọc danh sách video…');
  };

  /** Avatar chỉ tải lại khi đổi ảnh (link đã ký đổi mỗi lần, mã ảnh thì không) */
  const updateAvatar = async (id: string, url: string) => {
    const key = avatarKeyOf(url);
    const acc = account(id);
    if (!acc || (acc.avatarKey === key && acc.avatar)) return;
    const data = await downloadAvatar(url, storeIdOf(id), !!acc.proxyId);
    if (data) update((s) => ({ ...s, accounts: s.accounts.map((a) => (a.id === id ? { ...a, avatar: data, avatarKey: key } : a)) }));
  };

  /**
   * Ảnh bìa video bị loại: tải lần lượt từng ảnh, nghỉ ngẫu nhiên giữa các ảnh (như trình duyệt tải dần), qua đúng
   * proxy của tài khoản. Chỉ video chưa có ảnh → thường 0–2 ảnh mỗi lần làm mới.
   */
  const updateThumbs = async (id: string, punished: ParsedStudio['punished']) => {
    if (thumbsRunning.has(id)) return;
    const todo = thumbsToFetch(get().state?.data[id]?.disqualified ?? [], punished);
    if (!todo.length) return;
    thumbsRunning.add(id);
    try {
      for (const v of todo) {
        await new Promise((r) => setTimeout(r, 400 + Math.random() * 1100));
        const acc = account(id);
        if (!acc) return;
        const thumb = await downloadThumb(v.thumbUrl, storeIdOf(id), !!acc.proxyId);
        if (!thumb) continue;
        update((s) => {
          const d = s.data[id];
          if (!d) return s;
          const disqualified = d.disqualified.map((x) => (x.id === v.id ? { ...x, thumb } : x));
          return { ...s, data: { ...s.data, [id]: { ...d, disqualified } } };
        });
      }
    } finally {
      thumbsRunning.delete(id);
    }
  };

  /**
   * Ảnh bìa cho danh sách video theo tháng: tải THUMB_PARALLEL ảnh cùng lúc như trình duyệt (mỗi ảnh lệch nhau
   * 100–400 ms), qua đúng proxy của tài khoản, lưu thành file trong máy thay vì data URL trong state. Chỉ video chưa
   * có ảnh, ưu tiên tháng đang xem. Tài khoản bị xoá giữa chừng → dừng.
   */
  const updateVideoThumbs = async (id: string, videos: Parameters<typeof videoThumbsToFetch>[1]) => {
    if (videoThumbsRunning.has(id)) return;
    const todo = videoThumbsToFetch(get().state?.data[id]?.videos ?? [], videos, get().month);
    if (!todo.length) return;
    videoThumbsRunning.add(id);
    try {
      await runPool(
        todo,
        THUMB_PARALLEL,
        async (v) => {
          const acc = account(id);
          if (!acc) return;
          const file = await downloadThumbFile(v.thumbUrl, storeIdOf(id), !!acc.proxyId, thumbFileOf(id, v.id));
          if (!file) return;
          update((s) => {
            const d = s.data[id];
            if (!d) return s;
            const list = d.videos.map((x) => (x.id === v.id ? { ...x, thumbFile: file } : x));
            return { ...s, data: { ...s.data, [id]: { ...d, videos: list } } };
          });
        },
        () => 100 + Math.random() * 300,
        () => !account(id),
      );
    } finally {
      videoThumbsRunning.delete(id);
    }
  };

  /**
   * API thu nhập của từng video (earlyCheck.ts, video_reward_analytics) cho video đăng trong 7 ngày (videosToCheck),
   * hoặc các video `only` (màn chi tiết vừa mở): bài đăng mới đã bị loại chưa (hiện ngay, không chờ 1–2 ngày), tổng thu
   * nhập mới nhất và RPM của TikTok. Chạy sau lần làm mới, qua proxy của tài khoản; lỗi thì lần sau đọc lại. Gọi lúc
   * đang chạy → chạy thêm một lượt khi lượt này xong (checksQueued).
   */
  const runEarlyChecks = async (id: string, only?: string[]) => {
    if (checksRunning.has(id)) {
      // Gộp với lượt đã chờ: có lượt đầy đủ thì chạy đầy đủ, không thì gộp các video
      const queued = checksQueued.get(id);
      checksQueued.set(id, queued === null || !only ? null : [...new Set([...(queued ?? []), ...only])]);
      if (only) markChecking(only, true); // đang chờ lượt trước xong
      return;
    }
    const ids = only ?? videosToCheck(get().state?.data[id]).map((v) => v.id);
    const acc = account(id);
    if (!ids.length || !acc) {
      markChecking(ids, false);
      return;
    }
    checksRunning.add(id);
    markChecking(ids, true);
    /** Video còn chờ một lượt sau (gộp trong lúc lượt này chạy) → giữ loading */
    const queuedAgain = (v: string) => {
      const next = checksQueued.get(id);
      return Array.isArray(next) && next.includes(v);
    };
    try {
      const checks = await checkPendingVideos(id, ids, !!acc.proxyId, {
        stop: () => !account(id),
        // Mỗi video xong → gộp kết quả + tắt loading của dòng đó ngay, không chờ cả lượt
        onVideo: (videoId, check) => {
          if (check) {
            update((s) =>
              s.data[id] ? { ...s, data: { ...s.data, [id]: mergeParsed(s.data[id], { daily: [], checks: [check] }) } } : s,
            );
          }
          if (!queuedAgain(videoId)) markChecking([videoId], false);
        },
      });
      if (!checks?.length) return;
      // Ảnh bìa video bị loại: một lượt tải cho cả lượt kiểm tra (updateThumbs chạy mỗi tài khoản một lượt)
      const punished = checks
        .filter((c) => c.punished)
        .map((c) => ({ id: c.id, title: c.title ?? '', publishedAt: c.publishedAt, thumbUrl: c.thumbUrl }));
      if (punished.length) updateThumbs(id, punished);
    } catch (e) {
      // Kho chưa gắn proxy → không gọi bằng IP thật, lần làm mới sau thử lại
      if (__DEV__) console.log(`[EarlyCheck] dừng: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      checksRunning.delete(id);
      // Video chưa kịp đọc (dừng giữa chừng / lỗi proxy / chưa có mẫu URL) → tắt loading; video còn chờ lượt sau giữ
      const queued = checksQueued.has(id);
      const next = checksQueued.get(id);
      checksQueued.delete(id);
      markChecking(Array.isArray(next) ? ids.filter((v) => !next.includes(v)) : ids, false);
      if (queued) {
        if (account(id)) runEarlyChecks(id, next ?? undefined);
        else if (next) markChecking(next, false);
      }
    }
  };

  const markPostsFull = (id: string) =>
    update((s) => (s.data[id] ? { ...s, data: { ...s.data, [id]: { ...s.data[id], postsFullAt: Date.now() } } } : s));

  /** Xoá file ảnh bìa của video đã ra khỏi danh sách đã lưu (quá KEEP_VIDEO_DAYS) */
  const pruneVideoThumbs = (id: string) => {
    const d = get().state?.data[id];
    if (!d || videoThumbsRunning.has(id)) return;
    pruneThumbs(id, d.videos.flatMap((v) => (v.thumbFile ? [v.thumbFile.split('/')[1]] : [])));
  };

  /** Avatar đã lưu không phải của kênh này (bản cũ lấy nhầm ảnh trên trang) → xoá, hiện chữ cái đầu */
  const clearWrongAvatar = (id: string, uri: string) => {
    const acc = account(id);
    if (!acc?.avatar || imageIdOf(acc.avatarKey ?? '') === imageIdOf(uri)) return;
    update((s) => ({
      ...s,
      accounts: s.accounts.map((a) => (a.id === id ? { ...a, avatar: undefined, avatarKey: undefined } : a)),
    }));
  };

  /** Kết quả một lần làm mới (bằng trang hoặc gọi thẳng) → state, avatar, ảnh bìa */
  const applyResult = (id: string, plan: RefetchPlan | undefined, r: RefreshResult) => {
    if (r.kind === 'ok') {
      const knownKey = account(id)?.avatarKey;
      apply(id, r.parsed);
      // Lần mở trang: lưu tham số + mẫu URL để lần sau gọi thẳng (kể cả sau khi mở lại app – Keychain, studioCache.ts)
      // …rồi đọc API thu nhập của video 7 ngày gần nhất: bị loại sớm, thu nhập mới nhất, RPM (cần mẫu URL vừa lưu)
      rememberInsightParams(id, r.insightParams)
        .then(() => rememberStudioTemplates(id, r.studioUrls))
        .then(() => runEarlyChecks(id));
      // Đã đọc đủ tới đầu tháng trước → các lần làm mới trong 1 ngày tới chỉ đọc tháng này (refetch.ts)
      if (plan?.postsFull && r.postsDone) markPostsFull(id);
      // Lần này không đọc API user (refetch.ts) → nhận diện avatar của kênh bằng mã ảnh đã lưu, không lấy bừa
      // ảnh đầu tiên trên trang (có thể là avatar người khác)
      const known = r.parsed.avatarUri || r.parsed.avatarUrl || !knownKey ? r.parsed : { avatarUri: knownKey };
      const avatarUrl = pickAvatar(known, r.avatarUrls);
      if (avatarUrl) updateAvatar(id, avatarUrl);
      else if (r.parsed.avatarUri) clearWrongAvatar(id, r.parsed.avatarUri);
      updateThumbs(id, r.parsed.punished);
      pruneVideoThumbs(id);
      updateVideoThumbs(id, [...(r.parsed.videos ?? []), ...(r.parsed.posts ?? [])]);
    } else if (r.kind === 'expired') {
      setStatus(id, 'expired', EXPIRED);
      forgetStudioCache(id);
    } else {
      setStatus(id, 'error', r.message);
    }
  };

  /** Tài khoản đang gắn proxy / đang gọi thẳng (tính vào giới hạn MAX_PARALLEL) */
  const starting = new Set<string>();

  /** Tài khoản chờ mở trang ở nền (keep) */
  const keepQueue: string[] = [];
  /** Tài khoản đang gắn proxy để mở trang ở nền; null: không có / đã bị dừng */
  let keepStarting: string | null = null;

  const queueKeep = (id: string) => {
    if (!keepQueue.includes(id)) keepQueue.push(id);
  };

  /** Dừng / bỏ chờ việc mở trang ở nền của tài khoản. Mẫu URL vẫn cũ nên lần làm mới sau sẽ xếp hàng lại. */
  const cancelKeep = (id: string) => {
    const i = keepQueue.indexOf(id);
    if (i >= 0) keepQueue.splice(i, 1);
    if (keepStarting === id) keepStarting = null;
    if (get().keep === id) set({ keep: null });
  };

  /** App rảnh (không làm mới, không mở Studio / chi tiết video) → mở trang ở nền cho tài khoản chờ đầu tiên */
  const pumpKeep = () => {
    const s = get();
    if (keepStarting || s.keep || s.studio || s.videoFetch || s.active.length || s.queue.length || starting.size) return;
    const i = keepQueue.findIndex((q) => !s.busy[q]);
    if (i < 0) return;
    const [id] = keepQueue.splice(i, 1);
    keepStarting = id;
    // Gắn proxy TRƯỚC khi mở WebView; lỗi → không mở
    prepareNetwork(id).then((err) => {
      if (keepStarting !== id) return;
      keepStarting = null;
      if (err) pumpKeep();
      else set({ keep: id });
    });
  };

  /** Một tài khoản lấy từ hàng đợi: gắn proxy rồi giao cho StudioRefresher (RefreshHost) */
  const start = async (id: string) => {
    starting.add(id);
    try {
      if (!account(id)) {
        setBusy(id, null);
        return;
      }
      // Không kiểm tra cookie trước: kho WebView chưa được WebView nào mở (vd. vừa mở app) thì iOS trả danh sách
      // cookie rỗng → báo nhầm "hết phiên". StudioRefresher tự báo 'expired' khi trang chuyển sang đăng nhập.
      setBusy(id, 'Đang gắn proxy…');
      const err = await prepareNetwork(id);
      if (err) {
        setStatus(id, 'error', err);
        setBusy(id, null);
        return;
      }
      const plan = planRefetch(account(id), get().state?.data[id]);
      // Gọi thẳng API Studio trước (studioDirect.ts) – không được thì mở trang Monetization như cũ
      setBusy(id, 'Đang đọc số liệu…');
      const t0 = Date.now();
      let direct = null;
      try {
        direct = await refreshDirect(id, plan, !!account(id)?.proxyId, { onPartial: (p) => applyPartial(id, p) });
      } catch (e) {
        // Native từ chối vì kho chưa gắn proxy → dừng, không mở trang (tránh IP thật)
        setStatus(id, 'error', e instanceof Error ? e.message : String(e));
        setBusy(id, null);
        return;
      }
      if (__DEV__) console.log(`[StudioDirect] ${direct ? `ok ${direct.ms}ms ${direct.timeline}` : `không được → mở trang ${Date.now() - t0}ms`}`);
      if (!account(id)) {
        setBusy(id, null);
        return;
      }
      if (direct) {
        applyResult(id, plan, { kind: 'ok', ...direct, avatarUrls: [], insightParams: null, studioUrls: [] });
        setBusy(id, null);
        if (direct.stale) queueKeep(id);
        return;
      }
      // Giữ tổng số WebView ≤ MAX_PARALLEL: nhường chỗ của trang đang mở ở nền, xếp lại sau
      const { keep } = get();
      if (keep && get().active.length + 2 > MAX_PARALLEL) {
        cancelKeep(keep);
        queueKeep(keep);
      }
      setBusy(id, 'Đang mở trang Monetization…');
      set((s) => ({ active: [...s.active, id], refetch: { ...s.refetch, [id]: plan } }));
    } finally {
      starting.delete(id);
      pump();
    }
  };

  /** Lấp chỗ trống: chạy đồng thời tối đa MAX_PARALLEL tài khoản. Dừng nhận thêm khi đang mở cửa sổ Studio. */
  const pump = () => {
    while (!get().studio && get().queue.length > 0 && get().active.length + starting.size < MAX_PARALLEL) {
      const id = get().queue[0];
      set((s) => ({ queue: s.queue.slice(1) }));
      start(id);
    }
    pumpKeep();
  };

  /** State của bản thử nghiệm 1 tài khoản → tài khoản đầu tiên (cần đăng nhập lại vì cookie cũ ở kho mặc định) */
  const migrateOld = async (): Promise<TiktokState | null> => {
    const raw = await AsyncStorage.getItem(OLD_KEY);
    if (!raw) return null;
    try {
      const old = JSON.parse(raw) as { data?: unknown; who?: unknown; savedAt?: unknown };
      const data = ChannelDataSchema.safeParse(old.data);
      if (!data.success) return null;
      const who = typeof old.who === 'string' ? old.who : '';
      const id = newId();
      const parsed = TiktokStateSchema.safeParse({
        accounts: [
          {
            id,
            label: (who.split(' · ')[0] || 'Kênh 1').slice(0, 80),
            username: who.match(/^@(\S+)/)?.[1]?.slice(0, 80),
            nickname: who.split(' · ')[1]?.slice(0, 120),
            status: 'expired',
            lastRefreshAt: typeof old.savedAt === 'number' ? old.savedAt : undefined,
            lastError: 'App đã chuyển sang lưu đăng nhập riêng cho từng tài khoản – bấm "Đăng nhập lại"',
          },
        ],
        data: { [id]: data.data },
      });
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  };

  return {
    state: null,
    month: monthKey(),
    busy: {},
    active: [],
    refetch: {},
    queue: [],
    keep: null,
    studio: null,
    videoFetch: null,
    videoInsightError: {},
    checkingVideos: {},

    async load() {
      let state: TiktokState | null = null;
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw) {
          const p = TiktokStateSchema.safeParse(JSON.parse(raw));
          if (p.success) state = p.data;
        }
        if (!state) {
          state = await migrateOld();
          if (state) {
            persist(state);
            writing = writing.then(() => AsyncStorage.removeItem(OLD_KEY)).catch(() => {});
          }
        }
      } catch {
        // Hỏng dữ liệu lưu → bắt đầu trống
      }
      set({ state: state ?? TiktokStateSchema.parse({}) });
    },

    add(proxyId) {
      const accounts = get().state?.accounts ?? [];
      if (!multiAccountSupported && accounts.length >= 1) {
        Alert.alert(
          'Cần iOS 17 trở lên',
          'Trên iOS cũ hơn, mọi tài khoản dùng chung một nơi lưu đăng nhập nên app chỉ dùng được 1 tài khoản TikTok.',
        );
        return;
      }
      const id = newId();
      update((s) => ({
        ...s,
        accounts: [...s.accounts, { id, label: `Kênh ${s.accounts.length + 1}`, status: 'new' as const, pages: [], proxyId }],
      }));
      // Trên điện thoại: thêm xong mở luôn cửa sổ đăng nhập
      get().openStudio(id);
    },

    async saveProxy(p, password) {
      if (!multiAccountSupported) throw new Error('Proxy cho từng tài khoản cần iOS 17 trở lên');
      const old = get().state?.proxies.find((x) => x.id === p.id);
      if (!old && (get().state?.proxies.length ?? 0) >= 50) throw new Error('Tối đa 50 proxy');
      // Không có tài khoản ủy quyền thì không cần mật khẩu
      const pass = p.username ? password : '';
      if (pass !== undefined) await setProxyPassword(p.id, pass);
      const hasPassword = pass === undefined ? !!old?.hasPassword : pass.length > 0;
      const next: TiktokProxy = { ...p, hasPassword };
      update((s) => ({
        ...s,
        proxies: old ? s.proxies.map((x) => (x.id === p.id ? next : x)) : [...s.proxies, next],
      }));
      return p.id;
    },

    removeProxy(id) {
      const used = (get().state?.accounts ?? []).filter((a) => a.proxyId === id);
      if (used.length) {
        Alert.alert('Proxy đang được dùng', `Proxy này có ${used.length} tài khoản. Xoá các tài khoản đó trước rồi mới xoá proxy.`);
        return;
      }
      update((s) => ({ ...s, proxies: s.proxies.filter((p) => p.id !== id) }));
      setProxyPassword(id, '').catch(() => {});
    },

    setProxyCheck(id, check) {
      update((s) => ({ ...s, proxies: s.proxies.map((p) => (p.id === id ? { ...p, check } : p)) }));
    },

    moveProxy(id, to) {
      update((s) => {
        const from = s.proxies.findIndex((p) => p.id === id);
        const target = Math.max(0, Math.min(to, s.proxies.length - 1));
        if (from < 0 || from === target) return s;
        const proxies = [...s.proxies];
        const [moved] = proxies.splice(from, 1);
        proxies.splice(target, 0, moved);
        return { ...s, proxies };
      });
    },

    rename(id, label) {
      const l = label.trim().slice(0, 80);
      if (!l) return;
      update((s) => ({ ...s, accounts: s.accounts.map((a) => (a.id === id ? { ...a, label: l } : a)) }));
    },

    async remove(id) {
      const { busy, active, studio } = get();
      if (busy[id] || active.includes(id) || studio === id) {
        Alert.alert(BUSY_MSG);
        return;
      }
      set((s) => ({ queue: s.queue.filter((q) => q !== id) }));
      const keeping = get().keep === id;
      cancelKeep(id);
      update((s) => {
        const data = { ...s.data };
        delete data[id];
        return { ...s, accounts: s.accounts.filter((a) => a.id !== id), data };
      });
      // Kho chỉ xoá được khi WebView đã đóng hẳn (như ProxyProbe)
      if (keeping) await new Promise((r) => setTimeout(r, 1500));
      await removeStore(id);
      await forgetStudioCache(id);
      await pruneThumbs(id, null);
    },

    openStudio(id) {
      const { busy, active, queue, studio } = get();
      if (busy[id] || active.includes(id) || queue.includes(id)) {
        Alert.alert(BUSY_MSG);
        return;
      }
      if (studio) return;
      cancelKeep(id);
      setBusy(id, 'Đang gắn proxy…');
      prepareNetwork(id).then((err) => {
        if (err) {
          setBusy(id, null);
          Alert.alert('Không mở được TikTok Studio', err);
          return;
        }
        if (get().studio) {
          setBusy(id, null);
          return;
        }
        setBusy(id, 'Đang mở TikTok Studio – bấm Xong khi xong');
        set({ studio: id });
      });
    },

    async closeStudio(onStudio) {
      const id = get().studio;
      if (!id) return;
      set({ studio: null });
      setBusy(id, null);
      const loggedIn = onStudio || (await hasSession(id));
      update((s) => ({
        ...s,
        accounts: s.accounts.map((a) =>
          a.id !== id
            ? a
            : loggedIn
              ? { ...a, status: 'ok' as const, lastError: undefined }
              : { ...a, status: a.status === 'new' ? ('new' as const) : ('expired' as const) },
        ),
      }));
      // Vừa đăng nhập xong → đọc số liệu luôn; rồi chạy tiếp các tài khoản đang chờ
      if (loggedIn) get().refresh(id);
      pump();
    },

    refresh(id) {
      const { busy, studio, queue, active } = get();
      const acc = account(id);
      if (!acc || acc.status === 'new' || busy[id] || studio === id || active.includes(id) || queue.includes(id)) return;
      cancelKeep(id);
      setBusy(id, 'Đang chờ…');
      set((s) => ({ queue: [...s.queue, id] }));
      pump();
    },

    refreshAll() {
      // Theo thứ tự trên màn hình (nhóm proxy đã kéo thả), không theo thứ tự thêm tài khoản
      const s = get().state;
      displayOrder(s?.accounts ?? [], s?.proxies ?? [])
        .filter((a) => a.status !== 'new')
        .forEach((a) => get().refresh(a.id));
    },

    setMonth: (month) => set({ month }),

    setStep(id, text) {
      if (get().active.includes(id) && text) setBusy(id, text);
    },

    async finishRefresh(id, r) {
      if (!get().active.includes(id)) return;
      const plan = get().refetch[id];
      set((s) => {
        const refetch = { ...s.refetch };
        delete refetch[id];
        return { active: s.active.filter((a) => a !== id), refetch };
      });
      applyResult(id, plan, r);
      setBusy(id, null);
      pump();
    },

    finishKeep(id, r) {
      if (get().keep !== id) return;
      set({ keep: null });
      if (r.kind === 'ok') {
        rememberInsightParams(id, r.insightParams).then(() => rememberStudioTemplates(id, r.studioUrls));
      } else if (r.kind === 'expired') {
        setStatus(id, 'expired', EXPIRED);
        forgetStudioCache(id);
      }
      // Lỗi khác: số liệu đã hiện rồi, không báo; lần làm mới sau thử lại
      pump();
    },

    checkVideoStatuses(id, videoIds) {
      const { busy, active, queue, studio, videoFetch } = get();
      const acc = account(id);
      if (!acc || acc.status === 'new' || acc.status === 'expired') return;
      // Đang làm mới thì lần làm mới tự kiểm tra sau khi xong; không đụng kho đang mở Studio / đọc chi tiết video
      if (busy[id] || active.includes(id) || queue.includes(id) || starting.has(id) || studio === id || videoFetch?.id === id) return;
      const now = Date.now();
      const videos = get().state?.data[id]?.videos ?? [];
      const ids = videoIds.filter((v) => {
        const tried = statusTried.get(v);
        return videos.find((x) => x.id === v)?.status === 'unknown' && (tried == null || now - tried >= STATUS_RETRY_MS);
      });
      if (!ids.length) return;
      for (const v of ids) statusTried.set(v, now);
      markChecking(ids, true);
      (async () => {
        // Gắn proxy cho kho TRƯỚC mọi request (mở app chưa làm mới thì kho chưa gắn). Lỗi → không gọi gì.
        const err = await prepareNetwork(id);
        if (err) {
          if (__DEV__) console.log(`[StatusCheck] không gắn được proxy: ${err}`);
          for (const v of ids) statusTried.delete(v);
          markChecking(ids, false);
          return;
        }
        if (__DEV__) console.log(`[StatusCheck] ${ids.length} video chờ số liệu`);
        runEarlyChecks(id, ids);
      })();
    },

    loadVideoInsight(id, videoId) {
      const { busy, active, queue, studio, videoFetch } = get();
      const acc = account(id);
      if (!acc || videoFetch) return;
      const fail = (message: string) => set((s) => ({ videoInsightError: { ...s.videoInsightError, [videoId]: message } }));
      if (acc.status === 'new' || acc.status === 'expired') {
        fail('Tài khoản chưa đăng nhập hoặc đã hết phiên – đăng nhập lại rồi thử lại.');
        return;
      }
      // Không chạy song song với làm mới / cửa sổ Studio của cùng tài khoản
      if (busy[id] || active.includes(id) || queue.includes(id) || starting.has(id) || studio === id) {
        fail('Tài khoản đang làm mới hoặc đang mở Studio – đợi xong rồi bấm Thử lại.');
        return;
      }
      set((s) => {
        const videoInsightError = { ...s.videoInsightError };
        delete videoInsightError[videoId];
        return { videoInsightError, videoFetch: { id, video: videoId, page: false } };
      });
      setBusy(id, 'Đang gắn proxy…');
      const current = () => get().videoFetch?.video === videoId;
      (async () => {
        // Gắn proxy cho kho TRƯỚC mọi request (gọi thẳng lẫn trang video). Lỗi → không gọi gì.
        const err = await prepareNetwork(id);
        if (!current()) return;
        if (err) {
          get().finishVideoInsight({ kind: 'error', message: err });
          return;
        }
        setBusy(id, 'Đang đọc số liệu video…');
        const t0 = Date.now();
        let direct = null;
        try {
          direct = await fetchVideoInsightDirect(id, videoId, !!acc.proxyId);
        } catch (e) {
          // Native từ chối vì kho chưa gắn proxy → dừng, không thử cách khác
          if (current()) get().finishVideoInsight({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
          return;
        }
        if (!current()) return;
        if (__DEV__) console.log(`[VideoInsight] gọi thẳng: ${direct ? 'ok' : 'không được → mở trang video'} ${Date.now() - t0}ms`);
        if (direct) {
          get().finishVideoInsight({ kind: 'ok', data: direct, params: null });
          return;
        }
        cancelKeep(id);
        set({ videoFetch: { id, video: videoId, page: true } });
      })();
    },

    finishVideoInsight(r) {
      const f = get().videoFetch;
      if (!f) return;
      set({ videoFetch: null });
      setBusy(f.id, null);
      if (r.kind === 'ok') {
        rememberInsightParams(f.id, r.params);
        update((s) => (s.data[f.id] ? { ...s, data: { ...s.data, [f.id]: setVideoInsight(s.data[f.id], f.video, r.data) } } : s));
        // RPM + tổng thu nhập của TikTok ở API thu nhập của video (insight không có) – kho đã gắn proxy ở loadVideoInsight
        runEarlyChecks(f.id, [f.video]);
      } else {
        if (r.kind === 'expired') {
          setStatus(f.id, 'expired', EXPIRED);
          forgetStudioCache(f.id);
        }
        const message = r.kind === 'expired' ? 'Hết phiên đăng nhập – bấm "Đăng nhập lại" rồi thử lại.' : r.message;
        set((s) => ({ videoInsightError: { ...s.videoInsightError, [f.video]: message } }));
      }
      pump();
    },
  };
});

// Bản dev: truy cập store từ debugger (Hermes CDP) để kiểm tra làm mới / avatar
if (__DEV__) (globalThis as Record<string, unknown>).__tt = useTiktok;
