import AsyncStorage from '@react-native-async-storage/async-storage';
import Reactotron from 'reactotron-react-native';
import { name as appName } from './app.json';

// Chỉ dùng khi dev (index.js nạp file này trong __DEV__).
// Host tự lấy từ URL bundle của Metro nên chạy được cả simulator lẫn máy thật.
// Lưu ý: Reactotron chỉ thấy request bằng fetch/XHR của JS; request native
// (TTDataStore, WebView) đi qua proxy của tài khoản sẽ không hiện ở đây.
Reactotron.setAsyncStorageHandler(AsyncStorage)
  .configure({ name: appName })
  .useReactNative()
  .connect();

declare global {
  interface Console {
    tron: typeof Reactotron;
  }
}

console.tron = Reactotron;

export default Reactotron;
