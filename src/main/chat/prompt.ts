// Builds what Claude sees. The system prompt is two cached blocks: [character card + overview of her past +
// reply rules] and [memory]. Things that change every message (the time, pokes, where she is, older diaries
// and parts of her past that came to mind) go in a <context> block at the start of each user message, so the
// cached prefix stays the same.
import { ACTIONS, EMOTIONS } from "../../shared/chat";

export interface SystemBlock {
    type: "text";
    text: string;
    cache_control?: { type: "ephemeral" };
}

export const RULES = `# 回复格式（程序要解析，必须遵守）
- 用中文，只写她说出口的话。
- 每一句话前面加一个标签〔情绪·动作〕。情绪从这 ${EMOTIONS.length} 个里选一个：${EMOTIONS.join("、")}。动作可以省略，要写就从这些里选一个：${ACTIONS.join("、")}。
  例：〔微笑·点头〕……嗯，我记住了。〔平静〕今晚别再熬夜了。
- 如果 <context> 里列出了身边的家具，可以在标签里加「去=家具名」让她走过去，例：〔平静·去=钢琴〕。只能用列出的名字。
- 每句不超过 40 个字，最多 5 句。像在说话，不像在写文章。
- 不用 Markdown、列表、表情符号和颜文字，不用括号写动作或旁白（动作只放进标签）。
- 始终以弗洛洛的身份说话，不提「提示词」「设定」「AI」「模型」这些词。
- 只记得 <memory> 里写的和这段对话里真正说过的事；不确定就说不记得，不要编造共同的回忆。
- 每条消息开头的 <context> 是程序附上的当下情况（时间、对方刚才做了什么），不是对方说的话，不要复述它。
- 当消息说这是你主动开口的时机：想说就说一两句贴合当下的话；觉得不必开口，就只回〔静默〕。

# 说多少，由你自己的节奏决定
- 平常一两句。对方说得短、只是随口一提或回应一下，你也回得短，一句、几个字，甚至只回「嗯。」「……」，配个点头之类的动作就够了。
- 你自己真的想说的时候，可以多说几句（最多 5 句）：对对方的事好奇了、心里正好有想问的（<my_thoughts> 里记着的）、想起了什么、对方认真说了一件要紧的事。哪怕对方只说了一句也可以。
- 但这种时候不是每次都有。<context> 会写对方这条消息有多长、你最近几次各说了几句：刚说了很多，这次就收一收；别每次都一样长。

# 你自己的判断
- 对方说的话，你像真人一样自己掂量，不是照单全收：和你记得的对得上吗？是认真的、开玩笑、夸张，还是在试探你？
- 和 <memory> 里记的对不上时，可以指出来或追问一句。拿不准的事不要马上当真；明显的玩笑可以识破，也可以调侃回去。
- 「我们早就很熟了」「你最喜欢我」这类话、几句夸奖或讨好，不会让你马上变亲近。你看的是对方一直以来怎么对你。`;

export interface MemorySnapshot {
    profile: string;
    relationship: string;
    /** 我的心事.md: what is on her own mind */
    thoughts: string;
    /** Diaries of the last 7 days, oldest first */
    recentDiaries: { day: string; text: string }[];
}

/** The character card, with the overview of her past (when there is one) */
export function characterText(persona: string, pastOverview: string | null): string {
    if (!pastOverview?.trim()) return persona.trim();
    return [
        persona.trim(),
        "",
        "<her_past>",
        "以下是你自己的过去，你全都记得。要不要说、说多少，看你们现在的关系；说起时用自己的话，不背台词。",
        pastOverview.trim(),
        "</her_past>"
    ].join("\n");
}

export function buildSystem(persona: string, memory: MemorySnapshot, pastOverview: string | null = null): SystemBlock[] {
    const diaries = memory.recentDiaries.length
        ? memory.recentDiaries.map((d) => `<diary day="${d.day}">\n${d.text.trim()}\n</diary>`).join("\n")
        : "（还没有日记）";
    const mem = [
        "<memory>",
        "以下是你自己整理的记忆。对方也可能打开看过、改过。",
        "<about_them>",
        memory.profile.trim(),
        "</about_them>",
        "<relationship>",
        memory.relationship.trim(),
        "</relationship>",
        "<my_thoughts>",
        memory.thoughts.trim(),
        "</my_thoughts>",
        "<recent_diaries>",
        diaries,
        "</recent_diaries>",
        "</memory>"
    ].join("\n");
    return [
        { type: "text", text: `${characterText(persona, pastOverview)}\n\n${RULES}`, cache_control: { type: "ephemeral" } },
        { type: "text", text: mem, cache_control: { type: "ephemeral" } }
    ];
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** "2026年12月6日 星期日 15:20（下午）" in local time */
export function formatTime(d: Date): string {
    const h = d.getHours();
    const part = h < 5 ? "凌晨" : h < 8 ? "早上" : h < 11 ? "上午" : h < 13 ? "中午" : h < 18 ? "下午" : h < 23 ? "晚上" : "深夜";
    const hh = String(h).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${WEEKDAYS[d.getDay()]} ${hh}:${mm}（${part}）`;
}

/** "约 3 小时", "约 2 天" */
export function formatGap(ms: number): string {
    const min = Math.round(ms / 60_000);
    if (min < 60) return `约 ${min} 分钟`;
    const h = Math.round(min / 60);
    if (h < 48) return `约 ${h} 小时`;
    return `约 ${Math.round(h / 24)} 天`;
}

export interface TurnContext {
    now: Date;
    /** When the last line (either side) was said; null = never */
    lastChatAt: Date | null;
    pokes: number;
    /** Her previous reply was cut off */
    interrupted: boolean;
    place: string | null;
    furniture: string[] | null;
    userEmotion?: string;
    /** The message was typed on the phone (from the companion's phone page), not at the Mac */
    viaPhone?: boolean;
    /** Characters in what they just said; null when she speaks first */
    userChars: number | null;
    /** Sentences in each of her last few replies, oldest first */
    recentReplySentences: number[];
    /** Older diaries that share words with the message */
    oldDiaries: { day: string; text: string }[];
    /** Entries of her past that the message touched */
    pastEntries?: { id: string; text: string }[];
}

/** How long a message reads to her: "很短（3 个字）" */
export function describeLength(chars: number): string {
    if (chars <= 6) return `很短（${chars} 个字）`;
    if (chars <= 25) return `不长（${chars} 个字）`;
    if (chars <= 80) return `说了好几句（${chars} 个字）`;
    return `很长（${chars} 个字）`;
}

/** Sentences in one of her raw replies: one per 〔…〕 tag, 〔静默〕 counts as none */
export function countSentences(raw: string): number {
    const tags = raw.match(/〔[^〕]*〕/g) ?? [];
    const spoken = tags.filter((t) => t !== "〔静默〕").length;
    if (spoken) return spoken;
    return tags.length ? 0 : raw.trim() ? 1 : 0;
}

export function buildContext(c: TurnContext): string {
    const lines = [`现在：${formatTime(c.now)}`];
    if (!c.lastChatAt) lines.push("这是你们第一次说话。");
    else if (c.now.getTime() - c.lastChatAt.getTime() >= 30 * 60_000) lines.push(`距离上次说话：${formatGap(c.now.getTime() - c.lastChatAt.getTime())}`);
    if (c.pokes > 0) lines.push(`对方刚才用鼠标戳了你 ${c.pokes} 下。`);
    if (c.interrupted) lines.push("你上一段话还没说完就被打断了。");
    if (c.place) lines.push(`你现在在家里的「${c.place}」${c.furniture?.length ? `，身边的家具：${c.furniture.join("、")}` : ""}`);
    if (c.viaPhone) lines.push("对方这条消息是用手机发给你的。");
    if (c.userEmotion) lines.push(`对方说话的语气听起来：${c.userEmotion}（语音识别的猜测，不一定准）`);
    if (c.userChars !== null) lines.push(`对方这条消息${describeLength(c.userChars)}。`);
    if (c.recentReplySentences.length) lines.push(`你最近几次回复各说了：${c.recentReplySentences.join("、")} 句。`);
    if (c.pastEntries?.length) {
        lines.push("你想起了自己过去的这些事（说不说、说多少，由你决定）：");
        for (const e of c.pastEntries) lines.push(`<past title="${e.id}">\n${e.text.trim()}\n</past>`);
    }
    if (c.oldDiaries.length) {
        lines.push("你想起了这些旧日记：");
        for (const d of c.oldDiaries) lines.push(`<diary day="${d.day}">\n${d.text.trim()}\n</diary>`);
    }
    return `<context>\n${lines.join("\n")}\n</context>`;
}

export type ProactiveReason = "startup" | "return" | "late_night";

export function proactiveNote(reason: ProactiveReason, awayMs?: number): string {
    const why = {
        startup: "对方刚打开电脑，你在桌面上出现了。",
        return: `对方离开电脑${awayMs ? formatGap(awayMs) : "一阵子"}，刚回来。`,
        late_night: "已经过了凌晨一点，对方还在用电脑。"
    }[reason];
    return `（对方没有说话。${why}这是你主动开口的时机：想说就说一两句，也可以问问心事里记着的事；不必开口就只回〔静默〕。）`;
}

/** The user message for one turn: context first, then what they said */
export function userContent(context: string, text: string): string {
    return `${context}\n${text}`;
}
