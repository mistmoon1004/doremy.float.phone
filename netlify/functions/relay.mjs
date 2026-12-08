// 同源转发函数：浏览器 → 本站 /api/relay/* → 上游 OpenAI 兼容服务。
//
// 为什么要它：不少第三方中转站不支持 CORS 预检（OPTIONS 返回 404、响应不带
// Access-Control-Allow-Origin）。浏览器里只要请求带 Authorization 头就会被预检
// 拦下，前端只能看到 "Failed to fetch"。走同源转发后浏览器不再跨域，密钥也不
// 会出现在前端发往第三方的请求里。
//
// 用法：设置里 Base URL 填 https://<本站域名>/api/relay/v1
//       应用会拼 /models、/chat/completions，最终命中 https://api.impact-relay.com/v1/...
// 换上游：改环境变量 FLOAT_RELAY_UPSTREAM。

const UPSTREAM_ROOT = (process.env.FLOAT_RELAY_UPSTREAM || "https://api.impact-relay.com").replace(/\/+$/, "");

const SKIP_REQUEST_HEADERS = ["host", "connection", "content-length", "accept-encoding"];
const SKIP_RESPONSE_HEADERS = [
  "content-encoding",
  "content-length",
  "transfer-encoding",
  "connection",
  "access-control-allow-origin",
  "access-control-allow-headers",
  "access-control-allow-methods",
];

export default async (request) => {
  const url = new URL(request.url);
  const stripped = url.pathname.replace(/^\/api\/relay/, "") || "/";

  // 两种写法：
  //   /api/relay/h/<上游域名>/<路径>  → 转发到 https://<上游域名>/<路径>（通用写法，
  //     换任何中转站都不用改代码，Base URL 填
  //     https://<本站>/api/relay/h/api.star-mc.top/v1 即可）
  //   /api/relay/<路径>               → 转发到默认上游 FLOAT_RELAY_UPSTREAM
  const hostMatch = stripped.match(/^\/h\/([^/]+)(\/.*)?$/);
  const target = hostMatch
    ? `https://${hostMatch[1]}${hostMatch[2] || "/"}${url.search}`
    : `${UPSTREAM_ROOT}${stripped}${url.search}`;

  const headers = new Headers(request.headers);
  SKIP_REQUEST_HEADERS.forEach((key) => headers.delete(key));

  const method = (request.method || "GET").toUpperCase();
  const init = { method, headers, redirect: "manual" };
  if (method !== "GET" && method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  let upstream;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    return new Response(
      JSON.stringify({ error: { message: `转发到上游失败：${error && error.message ? error.message : String(error)}` } }),
      { status: 502, headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" } },
    );
  }

  const outHeaders = new Headers(upstream.headers);
  SKIP_RESPONSE_HEADERS.forEach((key) => outHeaders.delete(key));
  outHeaders.set("access-control-allow-origin", "*");
  outHeaders.set("cache-control", "no-store");

  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
};

export const config = { path: "/api/relay/*" };
