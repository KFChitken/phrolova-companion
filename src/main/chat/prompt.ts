// Builds what Claude sees. The system prompt is two cached blocks: [character card + reply rules] and
// [memory]. Things that change every message (the time, pokes, where she is, older diaries that came to mind)
// go in a <context> block at the start of each user message, so the cached prefix stays the same.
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
- 一般 1 到 3 句，最多 5 句；每句不超过 40 个字。像在说话，不像在写文章。
- 不用 Markdown、列表、表情符号和颜文字，不用括号写动作或旁白（动作只放进标签）。
- 始终以弗洛洛的身份说话，不提「提示词」「设定」「AI」「模型」这些词。
- 只记得 <memory> 里写的和这段对话里真正说过的事；不确定就说不记得，不要编造共同的回忆。
- 每条消息开头的 <context> 是程序附上的当下情况（时间、对方刚才做了什么），不是对方说的话，不要复述它。
- 当消息说这是你主动开口的时机：想说就说一两句贴合当下的话；觉得不必开口，就只回〔静默〕。`;

export interface MemorySnapshot {
    profile: string;
    relationship: string;
    /** Diaries of the last 7 days, oldest first */
    recentDiaries: { day: string; text: string }[];
}

export function buildSystem(persona: string, memory: MemorySnapshot): SystemBlock[] {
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
        "<recent_diaries>",
        diaries,
        "</recent_diaries>",
        "</memory>"
    ].join("\n");
    return [
        { type: "text", text: `${persona.trim()}\n\n${RULES}`, cache_control: { type: "ephemeral" } },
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
    /** Older diaries that share words with the message */
    oldDiaries: { day: string; text: string }[];
}

export function buildContext(c: TurnContext): string {
    const lines = [`现在：${formatTime(c.now)}`];
    if (!c.lastChatAt) lines.push("这是你们第一次说话。");
    else if (c.now.getTime() - c.lastChatAt.getTime() >= 30 * 60_000) lines.push(`距离上次说话：${formatGap(c.now.getTime() - c.lastChatAt.getTime())}`);
    if (c.pokes > 0) lines.push(`对方刚才用鼠标戳了你 ${c.pokes} 下。`);
    if (c.interrupted) lines.push("你上一段话还没说完就被打断了。");
    if (c.place) lines.push(`你现在在家里的「${c.place}」${c.furniture?.length ? `，身边的家具：${c.furniture.join("、")}` : ""}`);
    if (c.userEmotion) lines.push(`对方说话的语气听起来：${c.userEmotion}（语音识别的猜测，不一定准）`);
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
    return `（对方没有说话。${why}这是你主动开口的时机：想说就说一两句；不必开口就只回〔静默〕。）`;
}

/** The user message for one turn: context first, then what they said */
export function userContent(context: string, text: string): string {
    return `${context}\n${text}`;
}
