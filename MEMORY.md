# Lưu ý quan trọng của project

## 1. Proxy của tài khoản là bắt buộc (QUAN TRỌNG NHẤT)

Khi xây dựng tính năng mới hoặc điều chỉnh bất kỳ chỗ nào, **mọi kết nối mạng thay mặt một tài khoản TikTok phải đi qua proxy đã gắn cho tài khoản đó**. Không bao giờ để lộ IP thật của máy.

- Áp dụng cho mọi thứ: WebView (Studio, đăng nhập), gọi API, tải avatar, ảnh bìa video, kiểm tra trạng thái, v.v.
- Gắn proxy cho kho WebView **trước** khi mở WebView (`applyProxy` trong `src/tiktok/native.ts`). Gắn lỗi thì **không** mở WebView, không chuyển sang mạng trực tiếp.
- Tài khoản có proxy mà kho chưa gắn proxy → native phải từ chối, không tải bằng IP thật (xem `fetchThumb`, `downloadThumb`, `downloadAvatar`).
- Không dùng `fetch` của JS cho request của tài khoản có proxy: `fetch` không đi qua proxy và lộ UA của app. Đi qua native (`TTDataStore`) với proxy của kho `storeId`.
- WebRTC luôn tắt trong WebView TikTok (`webRTCDisabled`): STUN gửi bằng UDP, không qua proxy → lộ IP thật.
- Không mở link bằng `Linking.openURL` (Safari / app TikTok) và không đưa link vào `Share` (bảng chia sẻ của iOS tự tải trang làm ảnh xem trước, kể cả link nằm trong chữ): đều đi bằng IP thật. Chỉ chép link (`copyText` trong `native.ts`).
- Cấu hình proxy native đặt `nw_proxy_config_set_failover_allowed(pc, false)`: proxy lỗi thì request lỗi, không tự nối thẳng. Đừng bỏ dòng này.
- Đổi proxy đang dùng / gắn 2 tài khoản vào cùng 1 proxy phải cảnh báo người dùng.
- Mật khẩu proxy lưu trong Keychain theo `proxyId`, không lưu trong store JS.
- Khi review hoặc viết code mới, tự hỏi: "Request này đi ra bằng IP nào?" Nếu câu trả lời có thể là IP thật thì phải sửa.

## 2. Bản mobile phải giống bản desktop

App này là bản iOS của tính năng TikTok Creator Rewards trong app Electron `/Users/ngyuensyduc/video-edittor-github` (`src/main/tiktok`, `src/renderer/src/components/tiktok`). Thêm/sửa tính năng thì đọc cách desktop làm trước, giữ cùng hành vi, câu chữ, màu sắc; giữ `src/core` đồng bộ với code dùng chung của desktop.

## 3. Bản vá react-native-webview

`patches/react-native-webview+14.0.1.patch` thêm `dataStoreIdentifier` (mỗi tài khoản một `WKWebsiteDataStore`, iOS 17+) và `webRTCDisabled`. Nâng cấp react-native-webview thì phải vá lại và kiểm tra lại cả hai.

## 4. Không phát hành trên App Store

App chỉ cài nội bộ, nên được dùng private API của WebKit/Apple (ví dụ `_setPeerConnectionEnabled:`). Vẫn kiểm tra bằng `respondsToSelector` và thử lại sau mỗi lần nâng iOS. Nếu sau này đưa lên App Store/TestFlight công khai thì phải xem lại.

## 5. Môi trường dev

Simulator chậm hoặc Metro debugger không kết nối được: kiểm tra `scutil --proxy` trước, vì PAC proxy công ty trên Wi-Fi của Mac không truy cập được khi ở ngoài công ty.
