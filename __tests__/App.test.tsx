/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import App from '../App';

test('renders correctly', async () => {
  let root: ReactTestRenderer.ReactTestRenderer | undefined;
  await ReactTestRenderer.act(async () => {
    root = ReactTestRenderer.create(<App />);
  });
  // Gỡ ra để dọn hẹn giờ / listener của màn hình, tránh chạy tiếp sau khi test xong
  await ReactTestRenderer.act(async () => root?.unmount());
});
