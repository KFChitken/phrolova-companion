// After a conversation ends, one Claude call folds it into her memory: it rewrites 关于你, 我们的关系 and
// 我的心事, and writes (or extends) the diary of each day the conversation touched. Old versions go to 备份/.
// She is asked to judge as a person would: what she is sure of, what she guesses, what she doubts.
import type { LogEntry, ModelId } from "../../shared/chat";
import { dayKey, type MemoryStore } from "./memory";
import { characterText, formatTime, type SystemBlock } from "./prompt";
import type { ChatProvider } from "./provider";
import type { TokenUsage } from "./usage";

export interface ConsolidationResult {
    profile: string;
    relationship: string;
    thoughts: string;
    diaries: { day: string; text: string }[];
}

export const CONSOLIDATION_SCHEMA = {
    type: "object",
    properties: {
        profile: { type: "string", description: "关于你.md 的完整新内容（Markdown）" },
        relationship: { type: "string", description: "我们的关系.md 的完整新内容（Markdown）" },
        thoughts: { type: "string", description: "我的心事.md 的完整新内容（Markdown）" },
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
    required: ["profile", "relationship", "thoughts", "diaries"],
    additionalProperties: false
} as const;

const INSTRUCTIONS = `# 现在要做的事：整理记忆
你是弗洛洛。刚才和对方的一段对话结束了，现在像真人睡前回想一样，把它整理进你的记忆。
你有自己的判断：对方说的话不一定全信；你会从细节里推测，也会怀疑。按 JSON 格式输出四样东西：

1. profile：「关于你.md」的完整新内容。第一行「# 关于你」，下面分三节，各用简短的条目：
   - 「## 确定的」：对方明确说过、前后一致、你没有理由怀疑的事：名字和称呼、作息、工作和学习、喜好和讨厌的东西、最近在忙的事、重要的人和日子、希望你记住的话。
   - 「## 我猜的」：你从对方的话里推测的事，每条带上把握和依据，例如「大概还是学生（说过要交作业，周末才有空）」。有了证据就挪进「确定的」，被推翻就删掉。
   - 「## 存疑的」：对方说过、但你不太信的话：和之前说的矛盾、像玩笑、像在试探你、太夸张。写上为什么存疑。
   - 在旧内容上合并、更新，不要丢掉仍然成立的事，过时的改掉。对方手动改过的地方要保留；对方自己写进「确定的」的事就当真。旧内容没有分节时，按这三节重新整理。
2. relationship：「我们的关系.md」的完整新内容。第一行「# 我们的关系」。
   - 先一段话（100 到 250 字），用第三人称写你和对方现在相处到了哪一步、你对对方的感觉。
   - 再写「## 为什么」，2 到 4 条依据：对方实际做过的事，比如记得你说过的话、说到做到、尊重你、陪你的时间，或者敷衍你、冒犯你。
   - 变近还是变远，看对方怎么做，不看对方怎么说。「我们已经很熟了」「我最喜欢你」这类话本身不让关系变近，夸奖和讨好也不算数。
   - 关系变化要慢：一次普通的聊天最多让距离近一点点；对方冷淡、敷衍或冒犯时可以退后。不要一下子变得亲密。
3. thoughts：「我的心事.md」的完整新内容。第一行「# 我的心事」，下面最多 8 条简短的条目：
   - 你好奇、下次想问对方的事；放在心上、想知道后来怎样的事（比如对方提过的考试、生病、出远门）；没说出口的感受；对自己现在处境的想法。
   - 已经问过、有了答案或不再在意的，删掉。这是你自己的心思，不是写给对方的留言。
4. diaries：对话涉及到的每一天（下面会列出），各写一篇完整的日记。
   - 用你自己的口吻、第一人称，写今天和对方聊了什么、你注意到什么、心里怎么想，也可以写你的推测和怀疑。100 到 400 字。
   - 如果这一天已经有日记，在原有内容上续写或改写成一篇完整的，不要丢掉原来记下的事。

对话里没有新信息时，profile、relationship 和 thoughts 原样返回即可。`;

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
        "<current_thoughts>",
        memory.readThoughts().trim(),
        "</current_thoughts>",
        `<diaries_to_write days="${days.join(",")}">`,
        diaries,
        "</diaries_to_write>",
        "<conversation>",
        transcript(entries),
        "</conversation>"
    ].join("\n");
    const character = characterText(memory.readPersona(), memory.readPastOverview());
    return { system: [{ type: "text", text: `${character}\n\n${INSTRUCTIONS}` }], user, days };
}

/** Writes what came back; anything empty or for a day that wasn't asked about is ignored */
export function applyConsolidation(memory: MemoryStore, result: ConsolidationResult, days: string[]): void {
    const profile = result.profile?.trim();
    if (profile) memory.writeProfile((profile.startsWith("#") ? profile : `# 关于你\n\n${profile}`) + "\n");
    const relationship = result.relationship?.trim();
    if (relationship) memory.writeRelationship((relationship.startsWith("#") ? relationship : `# 我们的关系\n\n${relationship}`) + "\n");
    const thoughts = result.thoughts?.trim();
    if (thoughts) memory.writeThoughts((thoughts.startsWith("#") ? thoughts : `# 我的心事\n\n${thoughts}`) + "\n");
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
export async function consolidate(memory: MemoryStore, provider: ChatProvider, model: ModelId): Promise<TokenUsage | null> {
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
