/* eslint-disable no-new-func -- kiểm tra script chèn vào trang: dựng hàm từ chính chuỗi script */
import { captureScript, insightWatchScript, watchScript } from './scripts';

/** Script chèn vào trang phải là JavaScript hợp lệ (lỗi thoát ký tự trong template string chỉ lộ ra lúc chạy) */
describe('script chèn vào trang TikTok Studio', () => {
  const parses = (src: string) => () => new Function(src);

  it('cú pháp hợp lệ', () => {
    expect(parses(watchScript('evtest1234'))).not.toThrow();
    expect(parses(insightWatchScript('evtest1234', '7711752435945016598', ['video_info']))).not.toThrow();
    expect(parses(captureScript('evtest1234', ['https://www.tiktok.com/a?b=1'], undefined, 0))).not.toThrow();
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
