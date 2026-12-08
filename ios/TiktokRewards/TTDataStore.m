// Kho dữ liệu WebView riêng cho từng tài khoản TikTok (giống session.fromPartition của bản desktop).
// WebView chọn kho qua prop dataStoreIdentifier (patch react-native-webview); module này chỉ để
// kiểm tra đăng nhập và xoá kho khi xoá tài khoản. Cần iOS 17+ (WKWebsiteDataStore dataStoreForIdentifier).

#import <React/RCTBridgeModule.h>
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

@interface TTDataStore : NSObject <RCTBridgeModule>
@end

@implementation TTDataStore

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup
{
  return YES;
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
  NSUUID *u = [[NSUUID alloc] initWithUUIDString:uuid];
  return u ? [WKWebsiteDataStore dataStoreForIdentifier:u] : nil;
}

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
/// Đọc được mọi định dạng UIImage hỗ trợ (WebP, PNG, JPEG…). null nếu lỗi.
RCT_EXPORT_METHOD(fetchAvatar : (NSString *)urlString resolve : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)reject)
{
  NSURL *url = [NSURL URLWithString:urlString];
  if (!url || ![url.scheme isEqualToString:@"https"]) {
    resolve([NSNull null]);
    return;
  }
  NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:url
                                                     cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                 timeoutInterval:10];
  [[[NSURLSession sharedSession]
      dataTaskWithRequest:req
        completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
          NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
          UIImage *img = (!error && status == 200 && data.length > 0 && data.length <= 5000000) ? [UIImage imageWithData:data] : nil;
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
          UIGraphicsImageRenderer *renderer = [[UIGraphicsImageRenderer alloc] initWithSize:CGSizeMake(side, side) format:fmt];
          NSData *jpeg = [renderer JPEGDataWithCompressionQuality:0.85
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
    WKWebsiteDataStore *store = [WKWebsiteDataStore dataStoreForIdentifier:u];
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
