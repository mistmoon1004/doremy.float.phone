"use client";

import { useEffect } from "react";

// 自动跨域兜底：任何发往第三方 API 的请求，直连失败（对方不支持 CORS 预检，
// 浏览器直接抛 TypeError: Failed to fetch）时，自动改走本站的同源转发
// /api/relay/h/<上游域名>/<路径>，用户不需要自己把 Base URL 换成转发地址。
//
// 已经能直连的站点（比如 api.agnes-ai.cn）第一次就成功，不会走转发，等于零影响。

const RELAY_PREFIX = "/api/relay/h/";

/** 只拦"看起来像 API"的跨域请求，避免把图片、统计脚本之类也塞进转发。 */
function looksLikeApiPath(pathname: string): boolean {
    return (
        /(^|\/)(v1|v1beta|v2)(\/|$)/i.test(pathname) ||
        /\/models$/i.test(pathname) ||
        /\/(chat\/completions|completions|responses|embeddings|messages)$/i.test(pathname)
    );
}

function relayUrlFor(rawUrl: string): string | null {
    let url: URL;
    try {
        url = new URL(rawUrl, window.location.origin);
    } catch {
        return null;
    }
    if (url.origin === window.location.origin) return null;
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.pathname.startsWith(RELAY_PREFIX)) return null;
    if (!looksLikeApiPath(url.pathname)) return null;
    return `${window.location.origin}${RELAY_PREFIX}${url.host}${url.pathname}${url.search}`;
}

type PatchedFetch = typeof window.fetch & { __floatCorsFallback?: boolean };

function installCorsFallback() {
        const original = window.fetch;
        if (!original || (original as PatchedFetch).__floatCorsFallback) return;

        const patched: PatchedFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
            // 请求体可能是一次性的流，失败后再用原对象会抛 "body already used"，
            // 所以先克隆一份备用。克隆失败（比如流式 body）就退回用 init 重发。
            let replay: Request | null = null;
            try {
                replay = input instanceof Request ? input.clone() : null;
            } catch {
                replay = null;
            }

            try {
                return await original(input, init);
            } catch (error) {
                // 跨域被拦、DNS 失败、连接被断，fetch 统一抛 TypeError
                if (!(error instanceof TypeError)) throw error;
                const rawUrl = typeof input === "string"
                    ? input
                    : input instanceof URL
                        ? input.href
                        : input.url;
                const relayUrl = relayUrlFor(rawUrl);
                if (!relayUrl) throw error;
                console.warn("[ApiCorsFallback] 直连失败，改走同源转发：", rawUrl, "→", relayUrl);
                if (replay) return original(new Request(relayUrl, replay));
                return original(relayUrl, init);
            }
        };
        patched.__floatCorsFallback = true;
        window.fetch = patched;
        console.info("[ApiCorsFallback] 已启用：直连失败自动转同源转发");
}

// 线上实测发现补丁装上后会被后续加载的脚本换回原生 fetch，这里做一次自愈：
// 每 500ms 检查一次，掉了就重新装（装过就跳过，不会层层套娃）。
function keepInstalled() {
    if (typeof window === "undefined") return;
    let attempts = 0;
    const timer = window.setInterval(() => {
        attempts += 1;
        if (attempts > 1200) {
            window.clearInterval(timer);
            return;
        }
        installCorsFallback();
    }, 500);
}

// 模块一加载就装，比等 React effect 更早，也不受组件是否挂载影响
if (typeof window !== "undefined") {
    installCorsFallback();
    keepInstalled();
}

export function ApiCorsFallback() {
    useEffect(() => {
        installCorsFallback();
    }, []);

    return null;
}