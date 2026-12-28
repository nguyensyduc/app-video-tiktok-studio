/* eslint-disable no-new-func -- kiểm tra script chèn vào trang: dựng hàm từ chính chuỗi script */
import { captureScript, insightWatchScript, watchScript } from './scripts';

/** Script chèn vào trang phải là JavaScript hợp lệ (lỗi thoát ký tự trong template string chỉ lộ ra lúc chạy) */
describe('script chèn vào trang TikTok Studio', () => {
  const parses = (src: string) => () => new Function(src);

  it('cú pháp hợp lệ', () => {
    expect(parses(watchScript('evtest1234'))).not.toThrow();
    expect(parses(insightWatchScript('evtest1234', '7711752435945016598', ['video_info']))).not.toThrow();
    expect(parses(captureScript('evtest1234', ['https://www.tiktok.com/a?b=1'], undefined, 0))).not.toThrow();
    const latest = { url: 'https://www.tiktok.com/tiktok/creator/manage/item_list/v1/?aid=1988', body: '{"cursor":0}', userUrl: undefined };
    expect(parses(captureScript('evtest1234', ['https://www.tiktok.com/a?b=1'], undefined, 0, latest))).not.toThrow();
  });

  it('captureScript: POST danh sách bài đăng với tt-csrf-token của API user, API user chỉ gọi một lần', async () => {
    const posted: string[] = [];
    const calls: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } }[] = [];
    const USER = 'https://www.tiktok.com/tiktokstudio/api/web/user?aid=1988';
    const LIST = 'https://www.tiktok.com/tiktok/creator/manage/item_list/v1/?aid=1988&device_id=1';
    const env = {
      document: { dispatchEvent: (e: { detail: string }) => posted.push(e.detail), querySelectorAll: () => [], documentElement: { lang: 'vi' } },
      window: {
        CustomEvent: function (_: string, o: { detail: string }) {
          return { detail: o.detail };
        },
      },
      location: { origin: 'https://www.tiktok.com' },
      URL,
      fetch: (url: string, init?: (typeof calls)[number]['init']) => {
        calls.push({ url, init });
        const body = url.startsWith(USER)
          ? '{"statusCode":0,"tt-csrf-token":"tok_9"}'
          : url.startsWith(LIST)
            ? '{"status_code":0,"item_list":[]}'
            : '{"status_code":0}';
        return Promise.resolve({ text: () => Promise.resolve(body) });
      },
      setTimeout: (fn: () => void) => fn(),
    };
    const latest = { url: LIST, body: '{"cursor":0,"size":20}', userUrl: USER };
    await new Function(...Object.keys(env), `return ${captureScript('evtest1234', [USER], undefined, 0, latest).replace(/\btrue;\s*$/, '')}`)(
      ...Object.values(env),
    );
    expect(calls.filter((c) => c.url === USER)).toHaveLength(1);
    const list = calls.find((c) => c.url === LIST)!;
    expect(list.init).toEqual({
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'tt-csrf-token': 'tok_9' },
      body: latest.body,
    });
    const msgs = posted.map((p) => JSON.parse(p));
    expect(msgs.some((m) => m.type === 'resp' && m.url === LIST)).toBe(true);
    expect(msgs.find((m) => m.type === 'enrich').result.okLatest).toBe(true);
  });

  it('captureScript: các trang bài đăng tiếp theo theo cursor, dừng khi tới video đăng trước postsSince', async () => {
    const LIST = 'https://www.tiktok.com/tiktok/creator/manage/item_list/v1/?aid=1988&device_id=1';
    const NOW_SEC = 1_800_000_000;
    const since = (NOW_SEC - 45 * 86_400) * 1000;
    const pages: Record<number, unknown> = {
      0: { status_code: 0, has_more: true, cursor: 20, item_list: [{ post_time: String(NOW_SEC - 86_400) }] },
      20: { status_code: 0, has_more: true, cursor: 40, item_list: [{ post_time: String(NOW_SEC - 50 * 86_400) }] },
      40: { status_code: 0, has_more: false, item_list: [] },
    };
    const cursors: number[] = [];
    const posted: string[] = [];
    const env = {
      document: { dispatchEvent: (e: { detail: string }) => posted.push(e.detail), querySelectorAll: () => [], documentElement: { lang: 'vi' } },
      window: {
        CustomEvent: function (_: string, o: { detail: string }) {
          return { detail: o.detail };
        },
      },
      location: { origin: 'https://www.tiktok.com' },
      URL,
      fetch: (url: string, init?: { body?: string }) => {
        let body = '{"status_code":0}';
        if (url === LIST) {
          const { cursor } = JSON.parse(init!.body!);
          cursors.push(cursor);
          body = JSON.stringify(pages[cursor]);
        }
        return Promise.resolve({ status: 200, text: () => Promise.resolve(body) });
      },
      setTimeout: (fn: () => void) => fn(),
    };
    const latest = { url: LIST, body: '{"cursor":0,"size":20}', userUrl: undefined };
    await new Function(...Object.keys(env), `return ${captureScript('evtest1234', [], undefined, since, latest).replace(/\btrue;\s*$/, '')}`)(
      ...Object.values(env),
    );
    expect(cursors).toEqual([0, 20]);
    const msgs = posted.map((p) => JSON.parse(p));
    expect(msgs.filter((m) => m.type === 'resp' && m.url === LIST)).toHaveLength(2);
  });

  it('insightWatchScript gọi lại request insight của video này (xin đủ loại), một lần', async () => {
    const posted: string[] = [];
    const insight = (vid: string) =>
      `https://www.tiktok.com/aweme/v2/data/insight/?aid=1988&tz_offset=25200&type_requests=${encodeURIComponent(
        JSON.stringify([{ insigh_type: 'video_rewards_data', aweme_id: vid }]),
      )}`;
    const entries = [
      { name: 'https://www.tiktok.com/aweme/v2/data/insight/?type_requests=%5B%7B%22insigh_type%22%3A%22vv_history%22%7D%5D' },
      { name: insight('1') },
      { name: insight('7711752435945016598') },
      { name: insight('7711752435945016598') },
    ];
    const fetched: string[] = [];
    const env = {
      document: { dispatchEvent: (e: { detail: string }) => posted.push(e.detail) },
      window: {
        CustomEvent: function (_: string, o: { detail: string }) {
          return { detail: o.detail };
        },
      },
      PerformanceObserver: function (cb: (l: { getEntries: () => unknown[] }) => void) {
        return { observe: () => cb({ getEntries: () => entries }) };
      },
      URL,
      fetch: (url: string) => {
        fetched.push(url);
        return Promise.resolve({ text: () => Promise.resolve('{"status_code":0}') });
      },
      setTimeout: (fn: () => void) => fn(),
    };
    const types = ['video_info', 'video_rewards_data'];
    new Function(...Object.keys(env), insightWatchScript('evtest1234', '7711752435945016598', types))(...Object.values(env));
    await new Promise((r) => setImmediate(r));
    expect(fetched).toHaveLength(1);
    const u = new URL(fetched[0]);
    expect(u.searchParams.get('tz_offset')).toBe('25200');
    expect(JSON.parse(u.searchParams.get('type_requests')!)).toEqual(types.map((t) => ({ insigh_type: t, aweme_id: '7711752435945016598' })));
    expect(posted.map((p) => JSON.parse(p))).toEqual([
      { type: 'insight', url: insight('7711752435945016598'), body: '{"status_code":0}' },
    ]);
  });
});
