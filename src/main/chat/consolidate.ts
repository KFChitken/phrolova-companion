// After a conversation ends, one Claude call folds it into her memory: it rewrites 关于你 and 我们的关系
// and writes (or extends) the diary of each day the conversation touched. Old versions go to 备份/.
import type { ChatModelId, LogEntry } from "../../shared/chat";
import { dayKey, type MemoryStore } from "./memory";
import { formatTime, type SystemBlock } from "./prompt";
import type { ChatProvider } from "./provider";
import type { TokenUsage } from "./usage";

export interface ConsolidationResult {
    profile: string;
    relationship: string;
    diaries: { day: string; text: string }[];
}

export const CONSOLIDATION_SCHEMA = {
    type: "object",
    properties: {
        profile: { type: "string", description: "关于你.md 的完整新内容（Markdown）" },
        relationship: { type: "string", description: "我们的关系.md 的完整新内容（Markdown）" },
        diaries: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    day: { type: "string", description: "YYYY-MM-DD" },
                    text: { type: "string", description: "这一天日记的完整新内容（Markdown）" }
                },
                required: ["day", "text"],
                additionalProperties: false
            }
        }
    },
    required: ["profile", "relationship", "diaries"],
    additionalProperties: false
} as const;

const INSTRUCTIONS = `# 现在要做的事：整理记忆
你是弗洛洛。刚才和对方的一段对话结束了，现在把它整理进你的记忆。按 JSON 格式输出三样东西：

1. profile：「关于你.md」的完整新内容。
   - 记下关于对方的事实：名字、怎么称呼、作息、工作和学习、喜好、讨厌的东西、最近在忙的事、重要的人和日子、说过希望你记住的话。
   - 在旧内容基础上合并、更新。不要丢掉旧内容里仍然成立的事；过时的改掉。对方手动改过的地方要保留。
   - 只写对方明确说过或能确定的事，不要猜。第一行保持「# 关于你」，用简短的条目。
2. relationship：「我们的关系.md」的完整新内容。第一行「# 我们的关系」，然后一段话（100 到 250 字），用第三人称写你和对方现在相处到了哪一步、你对对方的感觉。
   - 关系变化要慢：一次普通的聊天最多让距离近一点点；对方冷淡或冒犯时可以退后。不要一下子变得亲密。
3. diaries：对话涉及到的每一天（下面会列出），各写一篇完整的日记。
   - 用你自己的口吻、第一人称，写今天和对方聊了什么、你注意到什么、心里怎么想。100 到 400 字。
   - 如果这一天已经有日记，在原有内容上续写或改写成一篇完整的，不要丢掉原来记下的事。

对话里没有新信息时，profile 和 relationship 原样返回即可。`;

/** Days a set of log entries belongs to */
function daysOf(entries: LogEntry[]): string[] {
    return [...new Set(entries.map((e) => dayKey(new Date(e.t))))].sort();
}

function transcript(entries: LogEntry[]): string {
    return entries
        .map((e) => {
            const time = formatTime(new Date(e.t));
            if (e.role === "user") return `[${time}] 对方：${e.text}`;
            if (e.role === "assistant") return `[${time}] 你${e.proactive ? "（主动开口）" : ""}：${e.text}${e.interrupted ? "（被打断）" : ""}`;
            return `[${time}] （${e.text}）`;
        })
        .join("\n");
}

export function buildConsolidationRequest(
    memory: MemoryStore,
    entries: LogEntry[]
): { system: SystemBlock[]; user: string; days: string[] } {
    const days = daysOf(entries);
    const diaries = days
        .map((day) => {
            const text = memory.readDiary(day);
            return `<diary day="${day}">\n${text?.trim() || "（这一天还没有日记）"}\n</diary>`;
        })
        .join("\n");
    const user = [
        "<current_profile>",
        memory.readProfile().trim(),
        "</current_profile>",
        "<current_relationship>",
        memory.readRelationship().trim(),
        "</current_relationship>",
        `<diaries_to_write days="${days.join(",")}">`,
        diaries,
        "</diaries_to_write>",
        "<conversation>",
        transcript(entries),
        "</conversation>"
    ].join("\n");
    return { system: [{ type: "text", text: `${memory.readPersona().trim()}\n\n${INSTRUCTIONS}` }], user, days };
}

/** Writes what came back; anything empty or for a day that wasn't asked about is ignored */
export function applyConsolidation(memory: MemoryStore, result: ConsolidationResult, days: string[]): void {
    const profile = result.profile?.trim();
    if (profile) memory.writeProfile((profile.startsWith("#") ? profile : `# 关于你\n\n${profile}`) + "\n");
    const relationship = result.relationship?.trim();
    if (relationship) memory.writeRelationship((relationship.startsWith("#") ? relationship : `# 我们的关系\n\n${relationship}`) + "\n");
    for (const d of result.diaries ?? []) {
        const text = d.text?.trim();
        if (!text || !days.includes(d.day)) continue;
        memory.writeDiary(d.day, (text.startsWith("#") ? text : `# ${d.day}\n\n${text}`) + "\n");
    }
}

/**
 * Folds every log entry not yet in memory into it. Returns the tokens spent, or null when there was
 * nothing worth a call (no user line since last time).
 */
export async function consolidate(memory: MemoryStore, provider: ChatProvider, model: ChatModelId): Promise<TokenUsage | null> {
    const entries = memory.unconsolidated();
    if (entries.length === 0) return null;
    const upTo = entries[entries.length - 1]!.t;
    if (!entries.some((e) => e.role === "user")) {
        // Only things she said on her own: nothing new to learn
        memory.markConsolidated(upTo);
        return null;
    }
    const req = buildConsolidationRequest(memory, entries);
    const { value, usage } = await provider.json<ConsolidationResult>({
        model,
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        schema: CONSOLIDATION_SCHEMA as unknown as Record<string, unknown>
    });
    applyConsolidation(memory, value, req.days);
    memory.markConsolidated(upTo);
    return usage;
}
