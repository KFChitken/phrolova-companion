// The app's own web tools for outings on 阿里云百炼: reading a page (public pages only, its text, not when the site
// says no to AI) and 百炼's search (the request, and reading what comes back). No network: fetch is faked.
import { describe, expect, it } from "vitest";

import { ChatError } from "../../src/main/chat/provider";
import { bailianSearch, forbidsAi, htmlToText, PageError, privateHost, publicUrl, readPage, readSearchReply, SEARCH_MODEL } from "../../src/main/chat/web";

const page = (body: string | Uint8Array<ArrayBuffer>, init: { status?: number; type?: string; url?: string; headers?: Record<string, string> } = {}): Response => {
    const res = new Response(body, { status: init.status ?? 200, headers: { "content-type": init.type ?? "text/html; charset=utf-8", ...init.headers } });
    if (init.url) Object.defineProperty(res, "url", { value: init.url });
    return res;
};

describe("which addresses may be read", () => {
    it("only public http(s) pages", () => {
        for (const h of ["localhost", "127.0.0.1", "10.0.0.8", "192.168.1.2", "172.20.0.1", "169.254.169.254", "100.100.1.1", "[::1]", "fd00::1", "printer.local", "nas"]) expect(privateHost(h), h).toBe(true);
        for (const h of ["www.example.com", "8.8.8.8", "172.32.0.1", "wiki.biligame.com"]) expect(privateHost(h), h).toBe(false);
        expect(publicUrl("https://www.example.com/a")?.href).toBe("https://www.example.com/a");
        expect(publicUrl("file:///etc/passwd")).toBeNull();
        expect(publicUrl("http://user:pw@example.com/")).toBeNull();
        expect(publicUrl("http://127.0.0.1:8080/")).toBeNull();
    });
});

describe("a page's text", () => {
    it("keeps the article and drops scripts, menus and footers", () => {
        const html = `<html><head><title>旧 &amp; 新</title><meta property="og:title" content="一把琴的故事"><style>p{}</style></head>
            <body><nav>首页 | 登录</nav><header>站点</header>
            <article><h1>一把琴的故事</h1><p>1714 年，斯特拉迪瓦里做了这把琴。它的音色&nbsp;很亮。</p><script>alert(1)</script>
            <ul><li>拍卖价：一千万美元</li><li>买家：匿名</li></ul>${"<p>后来它去了很多地方，见过很多人，被很多双手拉过。</p>".repeat(3)}</article>
            <footer>版权所有</footer></body></html>`;
        const { title, text } = htmlToText(html);
        expect(title).toBe("一把琴的故事");
        expect(text).toContain("1714 年，斯特拉迪瓦里做了这把琴。它的音色 很亮。");
        expect(text).toContain("- 拍卖价：一千万美元");
        for (const gone of ["首页", "alert", "版权所有", "p{}"]) expect(text).not.toContain(gone);
    });

    it("notices a site that says no to AI", () => {
        expect(forbidsAi('<meta name="robots" content="noai, noimageai">', null)).toBe(true);
        expect(forbidsAi('<meta name="robots" content="index, follow">', null)).toBe(false);
        expect(forbidsAi("<p>hi</p>", "noai")).toBe(true);
    });
});

describe("reading a page", () => {
    it("reads it, cut to size, as a plain program", async () => {
        let asked: RequestInit | undefined;
        const r = await readPage(
            async (_u, init) => ((asked = init), page(`<title>T</title><body><p>${"字".repeat(50)}</p></body>`)),
            "https://www.example.com/a",
            20
        );
        expect(r.title).toBe("T");
        expect(r.text.startsWith("字".repeat(20))).toBe(true);
        expect(r.text).toContain("没读完");
        expect(JSON.stringify(asked?.headers)).toContain("PhrolovaCompanion");
    });

    it("decodes a GBK page", async () => {
        const gbk = new Uint8Array([0xc4, 0xe3, 0xba, 0xc3]); // 你好
        const body = new Uint8Array([...new TextEncoder().encode("<html><body><p>"), ...gbk, ...new TextEncoder().encode("</p></body></html>")]);
        const r = await readPage(async () => page(body, { type: "text/html; charset=gbk" }), "https://www.example.cn/", 100);
        expect(r.text).toBe("你好");
    });

    it("follows redirects one at a time and never on to a private address", async () => {
        const asked: string[] = [];
        const hops: Record<string, Response | (() => Response)> = {
            "https://short.link/a": () => new Response(null, { status: 302, headers: { location: "/b" } }),
            "https://short.link/b": () => new Response(null, { status: 301, headers: { location: "https://www.example.com/story" } }),
            "https://www.example.com/story": () => page("<title>故事</title><p>到了</p>"),
            "https://short.link/evil": () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:9000/admin" } }),
            "https://short.link/loop": () => new Response(null, { status: 302, headers: { location: "https://short.link/loop" } })
        };
        const fetchFn = async (u: string, init?: RequestInit): Promise<Response> => {
            asked.push(u);
            expect(init?.redirect).toBe("manual");
            const h = hops[u];
            if (!h) throw new Error(`unexpected ${u}`);
            return typeof h === "function" ? h() : h;
        };
        const r = await readPage(fetchFn, "https://short.link/a", 100);
        expect(r).toMatchObject({ url: "https://www.example.com/story", title: "故事", text: "到了" });
        expect(asked).toEqual(["https://short.link/a", "https://short.link/b", "https://www.example.com/story"]);
        asked.length = 0;
        await expect(readPage(fetchFn, "https://short.link/evil", 100)).rejects.toThrow("跳到了不能读的地方");
        expect(asked).toEqual(["https://short.link/evil"]);
        await expect(readPage(fetchFn, "https://short.link/loop", 100)).rejects.toThrow("跳转太多次");
    });

    it("won't read private addresses, redirects to them, files, or pages that say no to AI", async () => {
        const ok = async () => page("<p>x</p>");
        await expect(readPage(ok, "http://192.168.0.1/", 100)).rejects.toBeInstanceOf(PageError);
        await expect(readPage(async () => page("<p>x</p>", { url: "http://127.0.0.1/admin" }), "https://short.link/a", 100)).rejects.toThrow("跳到了不能读的地方");
        await expect(readPage(async () => page("%PDF", { type: "application/pdf" }), "https://www.example.com/a.pdf", 100)).rejects.toThrow("不是网页");
        await expect(readPage(async () => page('<meta name="robots" content="noai"><p>x</p>'), "https://www.example.com/", 100)).rejects.toThrow("不许 AI");
        await expect(readPage(async () => page("nope", { status: 404 }), "https://www.example.com/", 100)).rejects.toThrow("404");
        await expect(
            readPage(async () => {
                throw new Error("ECONNRESET");
            }, "https://www.example.com/", 100)
        ).rejects.toBeInstanceOf(PageError);
    });
});

// what DashScope streams back for a search with its sources (the shape in 百炼's web search documentation)
const SEARCH_SSE = [
    { output: { choices: [{ message: { role: "assistant", content: [{ text: "一把 1714 年的琴" }] } }], search_info: { search_results: [{ index: 1, title: "Stradivarius sold", url: "https://www.example.com/violin", site_name: "Example", icon: "" }] } }, usage: { input_tokens: 4000, output_tokens: 5 } },
    {
        output: {
            choices: [{ message: { role: "assistant", content: [{ text: "以一千万美元成交 [1]。" }] }, finish_reason: "stop" }],
            search_info: { search_results: [{ index: 1, title: "Stradivarius sold", url: "https://www.example.com/violin", site_name: "Example" }, { index: 2, title: "内网", url: "http://10.0.0.1/" }] }
        },
        usage: { input_tokens: 4000, output_tokens: 20, plugins: { search: { count: 2, strategy: "agent" } } }
    }
]
    .map((c) => `id:1\nevent:result\n:HTTP_STATUS/200\ndata:${JSON.stringify(c)}\n\n`)
    .join("");

describe("百炼's search", () => {
    it("reads the sources, the overview and how many searches were billed", () => {
        const r = readSearchReply(SEARCH_SSE);
        expect(r.hits).toEqual([{ url: "https://www.example.com/violin", title: "Stradivarius sold", site: "Example" }]);
        expect(r.overview).toBe("一把 1714 年的琴以一千万美元成交 [1]。");
        expect(r.searches).toBe(2);
        expect(r.usage).toEqual({ input: 4000, cacheWrite: 0, cacheRead: 0, output: 20 });
        // one plain JSON body works too
        expect(readSearchReply(JSON.stringify({ output: { search_info: { search_results: [{ url: "https://a.example/", title: "A" }] } } })).searches).toBe(1);
    });

    it("asks the small model to search, with the sources returned; only the search words go", async () => {
        let url = "";
        let init: RequestInit | undefined;
        const r = await bailianSearch(async (u, i) => ((url = u), (init = i), page(SEARCH_SSE, { type: "text/event-stream" })), "https://dashscope-intl.aliyuncs.com", "sk-x", "斯特拉迪瓦里 拍卖");
        expect(url).toBe("https://dashscope-intl.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation");
        const headers = init?.headers as Record<string, string>;
        expect(headers["Authorization"]).toBe("Bearer sk-x");
        expect(headers["X-DashScope-SSE"]).toBe("enable");
        const body = JSON.parse(String(init?.body)) as { model: string; input: { messages: { role: string; content: { text: string }[] }[] }; parameters: Record<string, unknown> };
        expect(body.model).toBe(SEARCH_MODEL);
        expect(body.parameters).toMatchObject({ enable_search: true, search_options: { search_strategy: "agent", enable_source: true }, result_format: "message" });
        expect(body.input.messages[1]!.content[0]!.text).toBe("斯特拉迪瓦里 拍卖");
        expect(r.hits).toHaveLength(1);
        expect(r.searches).toBe(2);
        expect(r.tokenUsd).toBeGreaterThan(0);
        expect(r.tokenUsd).toBeLessThan(0.001);
    });

    it("says what went wrong in the same words as the chat", async () => {
        const fails = (status: number, body = "{}") => bailianSearch(async () => page(body, { status, type: "application/json" }), "https://h", "k", "q");
        await expect(fails(401)).rejects.toMatchObject({ kind: "auth" });
        await expect(fails(429)).rejects.toMatchObject({ kind: "busy" });
        await expect(fails(400, JSON.stringify({ code: "Arrearage", message: "Access denied, please make sure your account is in good standing." }))).rejects.toMatchObject({ kind: "credit" });
        await expect(
            bailianSearch(async () => {
                throw new TypeError("fetch failed");
            }, "https://h", "k", "q")
        ).rejects.toBeInstanceOf(ChatError);
    });
});
