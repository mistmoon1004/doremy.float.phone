import type { NextRequest } from "next/server";

// 同源转发：把 /api/relay/<任意路径> 原样转给上游 OpenAI 兼容服务。
//
// 为什么需要它：不少第三方中转站不支持 CORS 预检（OPTIONS 直接 404、响应里也
// 没有 Access-Control-Allow-Origin）。浏览器里只要请求带了 Authorization 头，
// 就会被预检拦下，前端只能拿到 "Failed to fetch"。走同源路由后浏览器不再跨域，
// 由服务端去请求上游，密钥也不会出现在前端的跨域请求里。
//
// 用法：设置里把 Base URL 填成
//   https://<本站域名>/api/relay/v1
// 应用会在后面拼 /models、/chat/completions 等，最终命中
//   https://api.impact-relay.com/v1/models
// 想换上游时改环境变量 FLOAT_RELAY_UPSTREAM 即可，不用改代码。

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPSTREAM_ROOT = (process.env.FLOAT_RELAY_UPSTREAM || "https://api.impact-relay.com").replace(/\/+$/, "");

// 逐跳首部 + 由 fetch 自己重算的首部，不应透传
const SKIP_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "accept-encoding",
  // CORS 头统一由本路由重新给
  "access-control-allow-origin",
  "access-control-allow-headers",
  "access-control-allow-methods",
]);

async function forward(request: NextRequest, segments: string[]): Promise<Response> {
  const search = new URL(request.url).search;
  const target = `${UPSTREAM_ROOT}/${segments.join("/")}${search}`;

  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!SKIP_HEADERS.has(key.toLowerCase())) headers.set(key, value);
  });

  const method = request.method.toUpperCase();
  const init: RequestInit = {
    method,
    headers,
    redirect: "manual",
    cache: "no-store",
  };
  if (method !== "GET" && method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return new Response(JSON.stringify({ error: { message: `转发到上游失败：${message}` } }), {
      status: 502,
      headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" },
    });
  }

  const outHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!SKIP_HEADERS.has(key.toLowerCase())) outHeaders.set(key, value);
  });
  outHeaders.set("access-control-allow-origin", "*");
  outHeaders.set("cache-control", "no-store");

  // 直接把上游 body 流接回去：SSE 流式回复不会被攒成整段再返回。
  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

type RouteContext = { params: Promise<{ path?: string[] }> };

async function handler(request: NextRequest, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  return forward(request, path ?? []);
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;

export function OPTIONS(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers": "*",
      "access-control-max-age": "86400",
    },
  });
}