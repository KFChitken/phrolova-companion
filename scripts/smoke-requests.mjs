// The fake model's requests, as the smokes read them.
//
// Once her chat history is long enough to be cut, every reply that ends starts a memory fold: a JSON call to the memory
// model, recorded with the other requests. When it lands depends on when the reply ended, so it can come between any
// two requests, or be the last one; and it carries the whole talk, so it also holds the words a check looks for. A check
// that reads "the last request", "the next request" or "the request with these words" reads them without the folds.

/** The heading of the fold's instructions (src/main/chat/consolidate.ts); her chat rules never have it */
const FOLD_MARK = "# 现在要做的事：整理记忆";

/** Whether a request folds the talk into memory */
export const isFold = (r) => (r?.system ?? []).some((b) => String(b?.text ?? "").includes(FOLD_MARK));

/** The requests without the memory folds */
export const withoutFolds = (reqs) => reqs.filter((r) => !isFold(r));

/**
 * The requests made after the first `from`, memory folds left out, once at least `count` of them have come (waiting up
 * to `ms`; fewer if they don't come). `hooks` runs a function body against the main process's test hooks.
 */
export async function askedSince(hooks, from, { count = 1, ms = 10_000 } = {}) {
    const until = Date.now() + ms;
    for (;;) {
        const got = withoutFolds((await hooks("return h.chat.requests()")).slice(from));
        if (got.length >= count || Date.now() >= until) return got;
        await new Promise((r) => setTimeout(r, 100));
    }
}
