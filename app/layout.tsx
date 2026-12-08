import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ChatPluginBootstrap } from "@/components/chat-plugin-bootstrap";
import { ApiCorsFallback } from "@/components/api-cors-fallback";
import { ChatReasoningVisibilityController } from "@/components/chat-reasoning-visibility-controller";
import { CSSImportEnhancer } from "@/components/css-import-enhancer";
import { PWAManifestInjector } from "@/components/pwa-manifest-injector";
import { PWARegistrar } from "@/components/pwa-registrar";
import { DeviceCompatibilityBootstrap } from "@/components/device-compatibility-bootstrap";
import { GlobalNoticeHost } from "@/components/ui/global-notice-host";
import "../styles/fonts.css";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  // Android 键盘弹出时让浏览器原生压缩布局视口（而非只压缩 visualViewport）。
  // 配合 desktop-shell 的 --phone-screen-height 同步：输入栏天然贴在键盘上方，
  // 点击命中区域由原生布局保证，彻底避免手动抬升带来的视觉/hit-test 错位。
  interactiveWidget: "resizes-content",
};

export const metadata: Metadata = {
  title: "float",
  description: "float",
};

export default function RootLayout({
  children
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <head>
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        <meta name="theme-color" content="#f8f7f2" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <link rel="icon" href="/icon-192.png" type="image/png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="float" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="mobile-web-app-capable" content="yes" />
        {/* 分块自愈：新部署的 chunk 名会变，手机端首次下载大分块时容易超时/断流，
            webpack 只抛 ChunkLoadError，页面就停在启动页。这块只做一件事：某块下载
            失败时用 fetch 单独补拉一次（成功即写入 SW 运行时缓存），再重载从缓存取；
            最多重试 2 次、5 分钟内不叠加，避免无限刷新。 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{
var K="__float_chunk_retry_v1";
function budget(){try{var raw=sessionStorage.getItem(K);var o=raw?JSON.parse(raw):null;var now=Date.now();if(!o||now-o.t>300000)return{n:0,t:now};return o;}catch(e){return{n:0,t:Date.now()};}}
function save(o){try{sessionStorage.setItem(K,JSON.stringify(o));}catch(e){}}
window.addEventListener("error",function(e){
  var t=e&&e.target;
  if(!t||t.tagName!=="SCRIPT"||!t.src||t.src.indexOf("/_next/")===-1)return;
  var o=budget();if(o.n>=2)return;o.n=o.n+1;save(o);
  var url=t.src.split("?")[0];
  var go=function(){setTimeout(function(){try{location.reload();}catch(e){}},300);};
  try{fetch(url,{cache:"reload"}).then(function(r){if(r&&r.ok)go();}).catch(go);}catch(e){go();}
},true);
}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        <ApiCorsFallback />
        <PWAManifestInjector />
        <PWARegistrar />
        <DeviceCompatibilityBootstrap />
        <CSSImportEnhancer />
        <ChatPluginBootstrap />
        <ChatReasoningVisibilityController />
        <GlobalNoticeHost />
        {children}
      </body>
    </html>
  );
}
