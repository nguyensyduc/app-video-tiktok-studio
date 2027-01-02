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
/// Tham số chung + mẫu URL API của TikTok Studio theo tài khoản (studioCache.ts) – có device_id nên để trong Keychain
static NSString *const kStudioService = @"TiktokRewards.studio";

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
  // thumbsPath: thư mục ảnh bìa (đường dẫn tuyệt đối, đổi theo lần cài app) – JS ghép với tên file để hiện ảnh
  // appVersion / buildNumber: MARKETING_VERSION / CURRENT_PROJECT_VERSION của bản cài – hiện "1.0.1 (1)" trong app
  NSDictionary *info = NSBundle.mainBundle.infoDictionary;
  return @{
    @"supported" : @(supported),
    @"thumbsPath" : [self thumbsDir].path ?: @"",
    @"appVersion" : info[@"CFBundleShortVersionString"] ?: @"",
    @"buildNumber" : info[@"CFBundleVersion"] ?: @"",
  };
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
  return [self keychainQuery:proxyId service:kKeychainService];
}

- (NSMutableDictionary *)keychainQuery:(NSString *)account service:(NSString *)service
{
  return [@{
    (__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword,
    (__bridge id)kSecAttrService : service,
    (__bridge id)kSecAttrAccount : account,
  } mutableCopy];
}

- (NSString *)readPassword:(NSString *)proxyId
{
  return [self readKeychain:proxyId service:kKeychainService];
}

- (NSString *)readKeychain:(NSString *)account service:(NSString *)service
{
  if (account.length == 0) {
    return nil;
  }
  NSMutableDictionary *q = [self keychainQuery:account service:service];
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

/// Mã tài khoản: 12 ký tự hex (TiktokIdSchema)
static BOOL validAccountId(NSString *accountId)
{
  if (![accountId isKindOfClass:[NSString class]] || accountId.length != 12) {
    return NO;
  }
  return [accountId rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"] invertedSet]]
             .location == NSNotFound;
}

/// Đọc tham số Studio đã lưu của tài khoản (chuỗi JSON) – null nếu chưa có
RCT_EXPORT_METHOD(getStudioParams : (NSString *)accountId resolve : (RCTPromiseResolveBlock)resolve reject : (
                      RCTPromiseRejectBlock)reject)
{
  NSString *json = validAccountId(accountId) ? [self readKeychain:accountId service:kStudioService] : nil;
  resolve(json ?: [NSNull null]);
}

/// Lưu tham số Studio của tài khoản (chuỗi JSON ≤ 64 KB; rỗng / null → xoá). Chỉ máy này đọc được, không đồng bộ iCloud.
RCT_EXPORT_METHOD(setStudioParams : (NSString *)accountId json : (NSString *)json resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (!validAccountId(accountId)) {
    reject(@"keychain", @"Mã tài khoản không hợp lệ", nil);
    return;
  }
  SecItemDelete((__bridge CFDictionaryRef)[self keychainQuery:accountId service:kStudioService]);
  if (![json isKindOfClass:[NSString class]] || json.length == 0) {
    resolve(@YES);
    return;
  }
  NSData *data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (data.length > 65536) {
    reject(@"keychain", @"Dữ liệu quá lớn", nil);
    return;
  }
  NSMutableDictionary *q = [self keychainQuery:accountId service:kStudioService];
  q[(__bridge id)kSecValueData] = data;
  q[(__bridge id)kSecAttrAccessible] = (__bridge id)kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
  OSStatus st = SecItemAdd((__bridge CFDictionaryRef)q, NULL);
  if (st == errSecSuccess) {
    resolve(@YES);
  } else {
    reject(@"keychain", [NSString stringWithFormat:@"Không lưu được vào Keychain (mã %d)", (int)st], nil);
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
  // Proxy lỗi / không kết nối được → request lỗi luôn, KHÔNG được tự nối thẳng bằng IP thật của máy. Đặt rõ thay vì
  // dựa vào mặc định của iOS. Áp dụng cho mọi thứ dùng cấu hình này: WebView, gọi thẳng API, ảnh bìa, avatar.
  nw_proxy_config_set_failover_allowed(pc, false);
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

/// Tải ảnh (link CDN đã ký) → JPEG cỡ width×height, phủ kín + cắt phần thừa ở giữa.
/// Đi qua proxy của kho `uuid` nếu kho có proxy (không lộ IP thật). requireProxy: kho phải có proxy, không có thì
/// không tải (tài khoản dùng proxy mà proxy chưa gắn được → thà không có ảnh còn hơn tải bằng IP thật). nil nếu lỗi.
/// userAgent: UA của WebView (Safari) – mặc định NSURLSession gửi "TiktokRewards/… CFNetwork/…" (lộ tên app).
- (void)fetchJpeg:(NSString *)urlString
          storeId:(NSString *)uuid
        userAgent:(NSString *)ua
            width:(CGFloat)width
           height:(CGFloat)height
          quality:(CGFloat)quality
     requireProxy:(BOOL)requireProxy
             done:(void (^)(NSData *jpeg))done
{
  NSURL *url = [NSURL URLWithString:urlString];
  if (!url || ![url.scheme isEqualToString:@"https"]) {
    done(nil);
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
  if (requireProxy && !own) {
    done(nil);
    return;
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
                  done(nil);
                  return;
                }
                CGFloat scale = MAX(width / img.size.width, height / img.size.height);
                CGSize drawn = CGSizeMake(img.size.width * scale, img.size.height * scale);
                UIGraphicsImageRendererFormat *fmt = [UIGraphicsImageRendererFormat defaultFormat];
                fmt.scale = 1;
                fmt.opaque = YES;
                UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(width, height)
                                                                                           format:fmt];
                NSData *jpeg = [renderer
                    JPEGDataWithCompressionQuality:quality
                                           actions:^(UIGraphicsImageRendererContext *ctx) {
                                             [[UIColor colorWithWhite:0.15 alpha:1] setFill];
                                             [ctx fillRect:CGRectMake(0, 0, width, height)];
                                             [img drawInRect:CGRectMake((width - drawn.width) / 2, (height - drawn.height) / 2,
                                                                        drawn.width, drawn.height)];
                                           }];
                done(jpeg);
              }] resume];
  if (own) {
    [session finishTasksAndInvalidate];
  }
}

/// Đường dẫn API của TikTok Studio được gọi thẳng (studioGet) – chỉ API đọc số liệu, không có chữ ký chống bot
static NSSet<NSString *> *StudioGetPaths(void)
{
  static NSSet<NSString *> *paths;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    paths = [NSSet setWithArray:@[
      @"/aweme/v2/data/insight", @"/aweme/v2/data/insight/", @"/tiktokstudio/api/web/user",
      @"/tiktok/v1/creator/m10n_center/reward_analytics", @"/tiktok/v1/creator/m10n_center/reward_analytics_per_post",
      @"/tiktok/v1/creator/m10n_center/all_programs", @"/tiktok/v1/creator/m10n_center/video_reward_analytics"
    ]];
  });
  return paths;
}

/// Đường dẫn API của TikTok Studio được POST thẳng (studioPost) – chỉ API đọc danh sách bài đăng (tab Bài đăng của
/// Studio), không phải API thay đổi dữ liệu
static NSSet<NSString *> *StudioPostPaths(void)
{
  static NSSet<NSString *> *paths;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    // NSURL.path bỏ dấu "/" cuối → giữ cả hai dạng
    paths = [NSSet setWithArray:@[ @"/tiktok/creator/manage/item_list/v1", @"/tiktok/creator/manage/item_list/v1/" ]];
  });
  return paths;
}

static BOOL hasSessionCookie(NSArray<NSHTTPCookie *> *cookies)
{
  for (NSHTTPCookie *c in cookies) {
    if ([c.name isEqualToString:@"sessionid"] && [c.domain hasSuffix:@"tiktok.com"] && c.value.length > 0) {
      return YES;
    }
  }
  return NO;
}

/// Cookie của kho. Vừa mở app, kho chưa được WebView nào dùng thì getAllCookies trả danh sách RỖNG dù cookie vẫn còn
/// trên máy (đã đo trên iOS 17.2) → đánh thức kho bằng fetchDataRecords (~0,2 giây, chỉ đọc đĩa, không gọi mạng) rồi
/// đọc lại. Quá 3 giây thì dùng những gì đã có. `done` gọi đúng một lần, trên main thread.
static void readCookies(WKWebsiteDataStore *store, void (^done)(NSArray<NSHTTPCookie *> *cookies))
{
  [store.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
    if (hasSessionCookie(cookies)) {
      done(cookies);
      return;
    }
    __block BOOL finished = NO;
    void (^once)(NSArray<NSHTTPCookie *> *) = ^(NSArray<NSHTTPCookie *> *found) {
      if (finished) {
        return;
      }
      finished = YES;
      done(found);
    };
    [store fetchDataRecordsOfTypes:[NSSet setWithObject:WKWebsiteDataTypeCookies]
                 completionHandler:^(NSArray<WKWebsiteDataRecord *> *records) {
                   [store.httpCookieStore getAllCookies:once];
                 }];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 3 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
      once(cookies);
    });
  }];
}

/// Gọi API của TikTok Studio bằng cookie đăng nhập trong kho `uuid`, đi qua proxy của kho (studioGet / studioPost).
/// requireProxy: tài khoản dùng proxy → kho phải đã gắn proxy, chưa gắn thì từ chối (không gọi bằng IP thật). Header
/// như fetch() của trang Studio trong Safari (UA của WebView, Referer là trang Studio). Cookie TikTok trả về không ghi
/// lại vào kho. Trả { status, body } (body ≤ 2 MB).
- (void)studioRequest:(NSString *)urlString
               method:(NSString *)method
                paths:(NSSet<NSString *> *)paths
                 body:(NSString *)jsonBody
                 csrf:(NSString *)csrf
              storeId:(NSString *)uuid
            userAgent:(NSString *)ua
              referer:(NSString *)referer
         requireProxy:(BOOL)requireProxy
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject API_AVAILABLE(ios(17.0))
{
  NSURL *url = [urlString isKindOfClass:[NSString class]] ? [NSURL URLWithString:urlString] : nil;
  if (!url || ![url.scheme isEqualToString:@"https"] || ![url.host isEqualToString:@"www.tiktok.com"] ||
      ![paths containsObject:url.path]) {
    reject(@"studio", @"URL không hợp lệ", nil);
    return;
  }
  if (![referer isKindOfClass:[NSString class]] || ![referer hasPrefix:@"https://www.tiktok.com/"]) {
    reject(@"studio", @"Referer không hợp lệ", nil);
    return;
  }
  BOOL post = [method isEqualToString:@"POST"];
  if (post && (![jsonBody isKindOfClass:[NSString class]] || jsonBody.length > 8000 || ![jsonBody hasPrefix:@"{"])) {
    reject(@"studio", @"Body không hợp lệ", nil);
    return;
  }
  NSString *token = [csrf isKindOfClass:[NSString class]] ? csrf : nil;
  if (token.length > 0 &&
      (token.length > 200 ||
       [token rangeOfCharacterFromSet:[[NSCharacterSet
                                          characterSetWithCharactersInString:
                                              @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_=."] invertedSet]]
               .location != NSNotFound)) {
    reject(@"studio", @"Token không hợp lệ", nil);
    return;
  }
  WKWebsiteDataStore *store = [self storeFor:uuid];
  if (!store) {
    reject(@"studio", @"Mã kho không hợp lệ", nil);
    return;
  }
  NSArray *proxy = self.proxies[uuid];
  if (requireProxy && proxy.count == 0) {
    reject(@"proxy", @"Kho chưa gắn proxy – không gọi (tránh lộ IP thật)", nil);
    return;
  }
  readCookies(store, ^(NSArray<NSHTTPCookie *> *cookies) {
    NSURLSessionConfiguration *conf = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    if (proxy.count > 0) {
      conf.proxyConfigurations = proxy;
    }
    conf.HTTPShouldSetCookies = YES;
    conf.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
    for (NSHTTPCookie *c in cookies) {
      if ([c.domain hasSuffix:@"tiktok.com"]) {
        [conf.HTTPCookieStorage setCookie:c];
      }
    }
    NSURLSession *session = [NSURLSession sessionWithConfiguration:conf];
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                       cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                   timeoutInterval:20];
    if ([ua isKindOfClass:[NSString class]] && ua.length > 0) {
      [req setValue:ua forHTTPHeaderField:@"User-Agent"];
    }
    NSString *lang = [NSLocale preferredLanguages].firstObject ?: @"en-US";
    NSString *base = [lang componentsSeparatedByString:@"-"].firstObject ?: lang;
    [req setValue:@"application/json, text/plain, */*" forHTTPHeaderField:@"Accept"];
    [req setValue:[base isEqualToString:lang] ? lang : [NSString stringWithFormat:@"%@,%@;q=0.9", lang, base]
        forHTTPHeaderField:@"Accept-Language"];
    [req setValue:referer forHTTPHeaderField:@"Referer"];
    [req setValue:@"empty" forHTTPHeaderField:@"Sec-Fetch-Dest"];
    [req setValue:@"cors" forHTTPHeaderField:@"Sec-Fetch-Mode"];
    [req setValue:@"same-origin" forHTTPHeaderField:@"Sec-Fetch-Site"];
    if (post) {
      // Như axios của trang Studio: body JSON, Origin của trang, tt-csrf-token lấy từ API user
      req.HTTPMethod = @"POST";
      req.HTTPBody = [jsonBody dataUsingEncoding:NSUTF8StringEncoding];
      [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
      [req setValue:@"https://www.tiktok.com" forHTTPHeaderField:@"Origin"];
    }
    if (token.length > 0) {
      [req setValue:token forHTTPHeaderField:@"tt-csrf-token"];
    }
    [[session dataTaskWithRequest:req
                completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
                  if (error) {
                    reject(@"studio", error.localizedDescription, error);
                    return;
                  }
                  NSInteger status =
                      [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
                  NSString *body =
                      data.length <= 2000000 ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
                  resolve(@{@"status" : @(status), @"body" : body ?: @""});
                }] resume];
    [session finishTasksAndInvalidate];
  });
}

/// GET API số liệu của TikTok Studio (chỉ https://www.tiktok.com + đường dẫn trong StudioGetPaths: làm mới và màn chi
/// tiết video) – xem studioRequest
RCT_EXPORT_METHOD(studioGet : (NSString *)urlString storeId : (NSString *)uuid userAgent : (NSString *)ua referer : (
                      NSString *)referer requireProxy : (BOOL)requireProxy resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (@available(iOS 17.0, *)) {
    [self studioRequest:urlString
                 method:@"GET"
                  paths:StudioGetPaths()
                   body:nil
                   csrf:nil
                storeId:uuid
              userAgent:ua
                referer:referer
           requireProxy:requireProxy
                resolve:resolve
                 reject:reject];
  } else {
    reject(@"studio", @"Cần iOS 17 trở lên", nil);
  }
}

/// POST body JSON tới API đọc của TikTok Studio (chỉ đường dẫn trong StudioPostPaths: danh sách bài đăng), kèm header
/// tt-csrf-token như trang (csrf rỗng: không gửi) – xem studioRequest
RCT_EXPORT_METHOD(studioPost : (NSString *)urlString body : (NSString *)jsonBody csrf : (NSString *)csrf storeId : (
                      NSString *)uuid userAgent : (NSString *)ua referer : (NSString *)referer requireProxy : (BOOL)
                      requireProxy resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (@available(iOS 17.0, *)) {
    [self studioRequest:urlString
                 method:@"POST"
                  paths:StudioPostPaths()
                   body:jsonBody
                   csrf:csrf
                storeId:uuid
              userAgent:ua
                referer:referer
           requireProxy:requireProxy
                resolve:resolve
                 reject:reject];
  } else {
    reject(@"studio", @"Cần iOS 17 trở lên", nil);
  }
}

/// Như fetchJpeg nhưng trả "data:image/jpeg;base64,…" (null nếu lỗi)
- (void)fetchImage:(NSString *)urlString
           storeId:(NSString *)uuid
         userAgent:(NSString *)ua
             width:(CGFloat)width
            height:(CGFloat)height
           quality:(CGFloat)quality
      requireProxy:(BOOL)requireProxy
           resolve:(RCTPromiseResolveBlock)resolve
{
  [self fetchJpeg:urlString
          storeId:uuid
        userAgent:ua
            width:width
           height:height
          quality:quality
     requireProxy:requireProxy
             done:^(NSData *jpeg) {
               resolve(jpeg ? [@"data:image/jpeg;base64," stringByAppendingString:[jpeg base64EncodedStringWithOptions:0]]
                            : [NSNull null]);
             }];
}

/// Avatar 96×96 cắt vuông ở giữa (giống nativeImage ở bản desktop). requireProxy: tài khoản dùng proxy → kho chưa gắn
/// proxy thì không tải (như fetchThumb), không tải bằng IP thật.
RCT_EXPORT_METHOD(fetchAvatar : (NSString *)urlString storeId : (NSString *)uuid userAgent : (NSString *)ua requireProxy : (
                      BOOL)requireProxy resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  [self fetchImage:urlString storeId:uuid userAgent:ua width:96 height:96 quality:0.85 requireProxy:requireProxy resolve:resolve];
}

/// Ảnh bìa video 90×160 (dọc 9:16) cho danh sách video bị loại
RCT_EXPORT_METHOD(fetchThumb : (NSString *)urlString storeId : (NSString *)uuid userAgent : (NSString *)ua requireProxy : (
                      BOOL)requireProxy resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  [self fetchImage:urlString storeId:uuid userAgent:ua width:90 height:160 quality:0.75 requireProxy:requireProxy resolve:resolve];
}

#pragma mark - Ảnh bìa lưu thành file (danh sách video theo tháng)

/// Application Support/thumbs – không bị iOS dọn như Caches, không sao lưu iCloud
- (NSURL *)thumbsDir
{
  NSURL *base = [[NSFileManager defaultManager] URLsForDirectory:NSApplicationSupportDirectory
                                                       inDomains:NSUserDomainMask]
                    .firstObject;
  return [base URLByAppendingPathComponent:@"thumbs" isDirectory:YES];
}

/// "<12 hex>/<số>.jpg" – không cho đường dẫn ra ngoài thư mục ảnh
static BOOL validThumbName(NSString *name)
{
  if (![name isKindOfClass:[NSString class]]) {
    return NO;
  }
  NSRegularExpression *re = [NSRegularExpression regularExpressionWithPattern:@"^[a-f0-9]{12}/[0-9]{1,25}\\.jpg$"
                                                                      options:0
                                                                        error:nil];
  return [re numberOfMatchesInString:name options:0 range:NSMakeRange(0, name.length)] == 1;
}

/// Tải ảnh bìa 90×160 qua proxy của kho (như fetchThumb) rồi ghi vào thumbs/<name>. Trả name, null nếu lỗi.
RCT_EXPORT_METHOD(fetchThumbFile : (NSString *)urlString storeId : (NSString *)uuid userAgent : (NSString *)ua requireProxy : (
                      BOOL)requireProxy name : (NSString *)name resolve : (RCTPromiseResolveBlock)resolve reject : (
                          RCTPromiseRejectBlock)reject)
{
  if (!validThumbName(name)) {
    resolve([NSNull null]);
    return;
  }
  NSURL *file = [[self thumbsDir] URLByAppendingPathComponent:name];
  [self fetchJpeg:urlString
          storeId:uuid
        userAgent:ua
            width:90
           height:160
          quality:0.75
     requireProxy:requireProxy
             done:^(NSData *jpeg) {
               if (!jpeg) {
                 resolve([NSNull null]);
                 return;
               }
               NSFileManager *fm = [NSFileManager defaultManager];
               [fm createDirectoryAtURL:[file URLByDeletingLastPathComponent]
                   withIntermediateDirectories:YES
                                    attributes:nil
                                         error:nil];
               BOOL ok = [jpeg writeToURL:file options:NSDataWritingAtomic error:nil];
               if (ok) {
                 [file setResourceValue:@YES forKey:NSURLIsExcludedFromBackupKey error:nil];
               }
               resolve(ok ? name : [NSNull null]);
             }];
}

/// Xoá ảnh bìa của tài khoản không còn trong `keep` (tên file "<mã video>.jpg"); keep null → xoá cả thư mục
RCT_EXPORT_METHOD(pruneThumbs : (NSString *)accountId keep : (NSArray *)keep resolve : (RCTPromiseResolveBlock)
                      resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (!validAccountId(accountId)) {
    resolve(@NO);
    return;
  }
  NSFileManager *fm = [NSFileManager defaultManager];
  NSURL *dir = [[self thumbsDir] URLByAppendingPathComponent:accountId isDirectory:YES];
  if (![keep isKindOfClass:[NSArray class]]) {
    [fm removeItemAtURL:dir error:nil];
    resolve(@YES);
    return;
  }
  NSSet *kept = [NSSet setWithArray:keep];
  for (NSString *f in [fm contentsOfDirectoryAtPath:dir.path error:nil] ?: @[]) {
    if (![kept containsObject:f]) {
      [fm removeItemAtURL:[dir URLByAppendingPathComponent:f] error:nil];
    }
  }
  resolve(@YES);
}

/// Chép chữ vào bộ nhớ tạm (như window.api.copyText của bản desktop). Dùng thay bảng chia sẻ của iOS: bảng chia sẻ tự
/// tải trang của link (kể cả link nằm trong chữ) để làm ảnh xem trước – bằng IP thật, không qua proxy (đã đo).
RCT_EXPORT_METHOD(copyText : (NSString *)text resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  if (![text isKindOfClass:[NSString class]] || text.length == 0 || text.length > 4000) {
    resolve(@NO);
    return;
  }
  dispatch_async(dispatch_get_main_queue(), ^{
    [UIPasteboard generalPasteboard].string = text;
    resolve(@YES);
  });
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
