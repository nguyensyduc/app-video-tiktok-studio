// Kho dữ liệu WebView riêng cho từng tài khoản TikTok (giống session.fromPartition của bản desktop).
// WebView chọn kho qua prop dataStoreIdentifier (patch react-native-webview); module này kiểm tra đăng nhập,
// gắn proxy cho kho, lưu mật khẩu proxy (Keychain) và xoá kho khi xoá tài khoản.
// Cần iOS 17+ (WKWebsiteDataStore dataStoreForIdentifier / proxyConfigurations).

#import <Network/NSURLSession+Network.h>
#import <Network/Network.h>
#import <React/RCTBridgeModule.h>
#import <Security/Security.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

static NSString *const kKeychainService = @"TiktokRewards.proxy";

@interface TTDataStore : NSObject <RCTBridgeModule>
/// Kho đã gắn proxy: giữ tham chiếu để WebView mở sau đó (dataStoreForIdentifier cùng UUID) nhận đúng đối tượng
/// này cùng cấu hình proxy. WebKit không lưu proxy qua các lần mở app – JS gắn lại trước mỗi lần mở WebView.
@property (nonatomic, strong) NSMutableDictionary<NSString *, WKWebsiteDataStore *> *stores;
/// uuid → cấu hình proxy (nw_proxy_config_t) để tải avatar qua cùng proxy
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSArray *> *proxies;
@end

@implementation TTDataStore

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return YES;
}

- (instancetype)init
{
  if ((self = [super init])) {
    _stores = [NSMutableDictionary new];
    _proxies = [NSMutableDictionary new];
  }
  return self;
}

- (dispatch_queue_t)methodQueue
{
  return dispatch_get_main_queue();
}

- (NSDictionary *)constantsToExport
{
  BOOL supported = NO;
  if (@available(iOS 17.0, *)) {
    supported = YES;
  }
  return @{@"supported" : @(supported)};
}

- (NSDictionary *)getConstants
{
  return [self constantsToExport];
}

/// nil nếu không hỗ trợ hoặc UUID sai
- (WKWebsiteDataStore *)storeFor:(NSString *)uuid API_AVAILABLE(ios(17.0))
{
  WKWebsiteDataStore *kept = self.stores[uuid];
  if (kept) {
    return kept;
  }
  NSUUID *u = [[NSUUID alloc] initWithUUIDString:uuid];
  return u ? [WKWebsiteDataStore dataStoreForIdentifier:u] : nil;
}

#pragma mark - Keychain (mật khẩu proxy)

- (NSMutableDictionary *)keychainQuery:(NSString *)proxyId
{
  return [@{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : kKeychainService,
    (__bridge id)kSecAttrAccount : proxyId,
  } mutableCopy];
}

- (NSString *)readPassword:(NSString *)proxyId
{
  if (proxyId.length == 0) {
    return nil;
  }
  NSMutableDictionary *q = [self keychainQuery:proxyId];
  q[(__bridge id)kSecReturnData] = @YES;
  q[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitOne;
  CFTypeRef result = NULL;
  if (SecItemCopyMatching((__bridge CFDictionaryRef)q, &result) != errSecSuccess || !result) {
    return nil;
  }
  NSData *data = (__bridge_transfer NSData *)result;
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

/// Lưu mật khẩu proxy (chuỗi rỗng / null → xoá). Chỉ máy này đọc được, không đồng bộ iCloud.
RCT_EXPORT_METHOD(setProxyPassword : (NSString *)proxyId password : (NSString *)password resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (proxyId.length == 0) {
    reject(@"keychain", @"Thiếu mã proxy", nil);
    return;
  }
  SecItemDelete((__bridge CFDictionaryRef)[self keychainQuery:proxyId]);
  if (![password isKindOfClass:[NSString class]] || password.length == 0) {
    resolve(@YES);
    return;
  }
  NSMutableDictionary *q = [self keychainQuery:proxyId];
  q[(__bridge id)kSecValueData] = [password dataUsingEncoding:NSUTF8StringEncoding];
  q[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
  OSStatus st = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  if (st == errSecSuccess) {
    resolve(@YES);
  } else {
    reject(@"keychain", [NSString stringWithFormat:@"Không lưu được mật khẩu proxy vào Keychain (mã %d)", (int)st], nil);
  }
}

#pragma mark - Proxy

/// cfg: { type: 'http' | 'socks5', host, port, username?, password?, proxyId? } – thiếu password thì đọc Keychain theo proxyId
- (nw_proxy_config_t)proxyFrom:(NSDictionary *)cfg error:(NSString **)error API_AVAILABLE(ios(17.0))
{
  NSString *type = [cfg[@"type"] isKindOfClass:[NSString class]] ? cfg[@"type"] : @"http";
  NSString *host = [cfg[@"host"] isKindOfClass:[NSString class]] ? cfg[@"host"] : @"";
  NSInteger port = [cfg[@"port"] isKindOfClass:[NSNumber class]] ? [cfg[@"port"] integerValue] : 0;
  if (host.length == 0 || host.length > 253 || port < 1 || port > 65535) {
    *error = @"Máy chủ hoặc cổng proxy không hợp lệ";
    return nil;
  }
  nw_endpoint_t endpoint = nw_endpoint_create_host(host.UTF8String, [NSString stringWithFormat:@"%ld", (long)port].UTF8String);
  if (!endpoint) {
    *error = @"Máy chủ proxy không hợp lệ";
    return nil;
  }
  nw_proxy_config_t pc = [type isEqualToString:@"socks5"] ? nw_proxy_config_create_socksv5(endpoint)
                                                          : nw_proxy_config_create_http_connect(endpoint, nil);
  NSString *user = [cfg[@"username"] isKindOfClass:[NSString class]] ? cfg[@"username"] : @"";
  if (user.length > 0) {
    NSString *pass = [cfg[@"password"] isKindOfClass:[NSString class]] ? cfg[@"password"] : nil;
    if (!pass) {
      NSString *pid = [cfg[@"proxyId"] isKindOfClass:[NSString class]] ? cfg[@"proxyId"] : @"";
      pass = [self readPassword:pid];
    }
    nw_proxy_config_set_username_and_password(pc, user.UTF8String, pass.length > 0 ? pass.UTF8String : NULL);
  }
  return pc;
}

/// Gắn proxy cho kho của một tài khoản (null → mạng trực tiếp). Gọi TRƯỚC khi mở WebView dùng kho này.
RCT_EXPORT_METHOD(applyProxy : (NSString *)uuid config : (NSDictionary *)cfg resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (@available(iOS 17.0, *)) {
    WKWebsiteDataStore *store = [self storeFor:uuid];
    if (!store) {
      reject(@"proxy", @"Mã kho không hợp lệ", nil);
      return;
    }
    if (![cfg isKindOfClass:[NSDictionary class]]) {
      store.proxyConfigurations = @[];
      [self.proxies removeObjectForKey:uuid];
      [self.stores removeObjectForKey:uuid];
      resolve(@YES);
      return;
    }
    NSString *err = nil;
    nw_proxy_config_t pc = [self proxyFrom:cfg error:&err];
    if (!pc) {
      reject(@"proxy", err ?: @"Proxy không hợp lệ", nil);
      return;
    }
    store.proxyConfigurations = @[ pc ];
    self.stores[uuid] = store;
    self.proxies[uuid] = @[ pc ];
    resolve(@YES);
  } else {
    reject(@"proxy", @"Proxy cho từng tài khoản cần iOS 17 trở lên", nil);
  }
}

#pragma mark - Đăng nhập / avatar / xoá

/// true nếu kho có cookie sessionid của tiktok.com còn hạn
RCT_EXPORT_METHOD(hasSession : (NSString *)uuid resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  WKWebsiteDataStore *store = nil;
  if (@available(iOS 17.0, *)) {
    store = [self storeFor:uuid];
  }
  if (!store) {
    store = [WKWebsiteDataStore defaultDataStore];
  }
  [store.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
    BOOL found = NO;
    for (NSHTTPCookie *c in cookies) {
      if ([c.name isEqualToString:@"sessionid"] && [c.domain hasSuffix:@"tiktok.com"] && c.value.length > 0 &&
          (c.expiresDate == nil || c.expiresDate.timeIntervalSinceNow > 0)) {
        found = YES;
        break;
      }
    }
    resolve(@(found));
  }];
}

/// Tải avatar (link CDN đã ký) → "data:image/jpeg;base64,…" 96×96, cắt vuông ở giữa (giống nativeImage ở bản desktop).
/// Đi qua proxy của kho `uuid` nếu kho có proxy (không lộ IP thật). null nếu lỗi.
/// userAgent: UA của WebView (Safari) – mặc định NSURLSession gửi "TiktokRewards/… CFNetwork/…" (lộ tên app).
RCT_EXPORT_METHOD(fetchAvatar : (NSString *)urlString storeId : (NSString *)uuid userAgent : (NSString *)ua resolve : (
                      RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:urlString];
  if (!url || ![url.scheme isEqualToString:@"https"]) {
    resolve([NSNull null]);
    return;
  }
  NSURLSession *session = [NSURLSession sharedSession];
  BOOL own = NO;
  NSArray *proxy = [uuid isKindOfClass:[NSString class]] ? self.proxies[uuid] : nil;
  if (proxy.count > 0) {
    if (@available(iOS 17.0, *)) {
      NSURLSessionConfiguration *conf = [NSURLSessionConfiguration ephemeralSessionConfiguration];
      conf.proxyConfigurations = proxy;
      session = [NSURLSession sessionWithConfiguration:conf];
      own = YES;
    }
  }
  NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                     cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                 timeoutInterval:15];
  // Giống Safari tải <img> trong trang TikTok
  if ([ua isKindOfClass:[NSString class]] && ua.length > 0) {
    [req setValue:ua forHTTPHeaderField:@"User-Agent"];
  }
  [req setValue:@"image/webp,image/avif,image/jxl,image/heic,image/heic-sequence,video/*;q=0.8,image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5"
      forHTTPHeaderField:@"Accept"];
  [req setValue:@"https://www.tiktok.com/" forHTTPHeaderField:@"Referer"];
  [[session dataTaskWithRequest:req
              completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
                NSInteger status =
                    [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
                UIImage *img =
                    (!error && status == 200 && data.length > 0 && data.length <= 5000000) ? [UIImage imageWithData:data] : nil;
                if (!img || img.size.width <= 0 || img.size.height <= 0) {
                  resolve([NSNull null]);
                  return;
                }
                const CGFloat side = 96;
                CGFloat scale = MAX(side / img.size.width, side / img.size.height);
                CGSize drawn = CGSizeMake(img.size.width * scale, img.size.height * scale);
                UIGraphicsImageRendererFormat *fmt = [UIGraphicsImageRendererFormat defaultFormat];
                fmt.scale = 1;
                fmt.opaque = YES;
                UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(side, side)
                                                                                           format:fmt];
                NSData *jpeg = [renderer
                    JPEGDataWithCompressionQuality:0.85
                                           actions:^(UIGraphicsImageRendererContext *ctx) {
                                             [[UIColor colorWithWhite:0.15 alpha:1] setFill];
                                             [ctx fillRect:CGRectMake(0, 0, side, side)];
                                             [img drawInRect:CGRectMake((side - drawn.width) / 2, (side - drawn.height) / 2,
                                                                        drawn.width, drawn.height)];
                                           }];
                if (!jpeg) {
                  resolve([NSNull null]);
                  return;
                }
                resolve([@"data:image/jpeg;base64," stringByAppendingString:[jpeg base64EncodedStringWithOptions:0]]);
              }] resume];
  if (own) {
    [session finishTasksAndInvalidate];
  }
}

/// Xoá toàn bộ cookie/dữ liệu của kho rồi xoá luôn kho. WebView dùng kho phải đã đóng.
RCT_EXPORT_METHOD(remove : (NSString *)uuid resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (@available(iOS 17.0, *)) {
    NSUUID *u = [[NSUUID alloc] initWithUUIDString:uuid];
    if (!u) {
      resolve(@NO);
      return;
    }
    WKWebsiteDataStore *store = [self storeFor:uuid];
    // Bỏ tham chiếu giữ kho, nếu không iOS báo "kho đang được dùng" và không xoá được
    [self.stores removeObjectForKey:uuid];
    [self.proxies removeObjectForKey:uuid];
    [store removeDataOfTypes:[WKWebsiteDataStore allWebsiteDataTypes]
               modifiedSince:[NSDate distantPast]
           completionHandler:^{
             [WKWebsiteDataStore removeDataStoreForIdentifier:u
                                            completionHandler:^(NSError *error) {
                                              // Lỗi khi kho đang được dùng: dữ liệu đã xoá ở trên, kho rỗng còn lại vô hại
                                              resolve(@(error == nil));
                                            }];
           }];
  } else {
    resolve(@NO);
  }
}

@end
