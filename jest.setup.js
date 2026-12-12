/* eslint-env jest */
/* Mock các module native cho test chạy trong Node (không có iOS) */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// WebView thật cần module native RNCWebViewModule → thay bằng View rỗng
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const WebView = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: jest.fn(), reload: jest.fn(), goBack: jest.fn() }));
    return React.createElement(View, { testID: props.testID });
  });
  return { __esModule: true, default: WebView, WebView };
});
