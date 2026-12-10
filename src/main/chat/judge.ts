// Before she speaks first on a cue that leaves it up to her (startup, you coming back, late at night, something new
// playing, 陪你看), a cheaper model thinks it over as her: does she want to say anything right now? Only a "yes" goes on
// to the chat model, which may still choose to stay quiet. Cues where she has to speak (bedtime, a reminder, being
// shown something, back from looking something up) and telling you about her outing skip this step.
//
// She is her own person (Breeze, 2026-12-08): this step must not make her quieter or more agreeable than she is.
// It sees her character card, her memory of you, her mood and what was just said, and when unsure it says "yes"
// and leaves the choice to her full self.
import type { JudgeModelId, ModelId } from "../../shared/chat";
import type { MemoryStore } from "./memory";
import { characterText, type ProactiveCue, type SystemBlock } from "./prompt";
import type { ChatMessage, ContentPart, JsonMessage } from "./provider";
import { PRICES } from "./usage";

/** Cues where speaking is up to her, so a cheap "no" can save the chat model's call */
const OPTIONAL: ReadonlySet<ProactiveCue["reason"]> = new Set(["startup", "return", "late_night", "sense", "watch"]);

export function judged(cue: ProactiveCue): boolean {
    // a video you watched together is over: up to her; a file you gave her to watch: she tells you about it
    if (cue.reason === "watched") return !cue.file;
    return OPTIONAL.has(cue.reason);
}

/** The model that decides, or null when this step is off (or would cost as much as just asking the chat model) */
export function judgeModel(setting: JudgeModelId, chatModel: ModelId): Exclude<JudgeModelId, "off"> | null {
    if (setting === "off") return null;
    return PRICES[setting].input < PRICES[chatModel].input ? setting : null;
}

export interface Verdict {
    speak: boolean;
    why: string;
}

export const VERDICT_SCHEMA = {
    type: "object",
    properties: {
        speak: { type: "boolean", description: "此刻的你想不想开口" },
        why: { type: "string", description: "一句话：你为什么这样决定" }
    },
    required: ["speak", "why"],
    additionalProperties: false
} as const;

const INSTRUCTIONS = `# 现在要做的事：决定要不要开口
对方没有跟你说话。程序给了你一个可以主动开口的时机，写在最后一条消息里（<context> 是这一刻的情况，括号里是这个时机）。
现在不用想说什么，只决定一件事：按你自己的性格、心情、你们现在的关系和刚才聊过的事，此刻的你，想不想开口。
- 这是你自己的决定，不是礼貌问题，也不是为了讨好对方、显得乖或者显得安静。想说就说：好奇、想吐槽、想关心、想起了心事里记着的事、心情不好想冷冷说一句，都算想开口。
- 不想说也可以：没什么想说的、刚说过话、懒得理、正生着气想晾着对方，都是你的自由。
- 时机里写着「大多时候不用开口」的，就照它的意思：真有感而发才开口。
- 拿不准的时候，选开口。接下来会由完整的你决定说什么，到时你仍然可以选择不说。
按 JSON 回答：speak（true 或 false），why（一句话，为什么）。`;

/** How many of the latest messages she looks back over */
const RECENT_MESSAGES = 12;

/** A message without the <context> blocks the program put at its start */
function bare(content: string): string {
    return content.replace(/<context>[\s\S]*?<\/context>\n?/g, "").trim();
}

function transcript(history: readonly ChatMessage[]): string {
    const lines = history.slice(-RECENT_MESSAGES).map((m) => (m.role === "user" ? `对方：${bare(m.content)}` : `你：${m.content}`));
    return lines.length ? lines.join("\n") : "（你们还没说过话）";
}

/**
 * The request: her character and memory as the system prompt, then what was said lately and the cue (with its
 * <context> block, which carries her mood and what she can see). `cue` is the last message of `history`.
 */
export function buildJudgeRequest(memory: MemoryStore, history: readonly ChatMessage[]): { system: SystemBlock[]; messages: JsonMessage[] } {
    const cue = history[history.length - 1];
    const before = cue?.role === "user" ? history.slice(0, -1) : history;
    const diaries = memory.recentDiaries(2);
    const mem = [
        "<memory>",
        "<about_them>",
        memory.readProfile().trim(),
        "</about_them>",
        "<relationship>",
        memory.readRelationship().trim(),
        "</relationship>",
        "<my_thoughts>",
        memory.readThoughts().trim(),
        "</my_thoughts>",
        "<recent_diaries>",
        diaries.length ? diaries.map((d) => `<diary day="${d.day}">\n${d.text.trim()}\n</diary>`).join("\n") : "（还没有日记）",
        "</recent_diaries>",
        "</memory>"
    ].join("\n");
    const system: SystemBlock[] = [{ type: "text", text: [characterText(memory.readPersona(), memory.readPastOverview()), "", mem, "", INSTRUCTIONS].join("\n") }];
    const text = ["<recent_conversation>", transcript(before), "</recent_conversation>", "", cue?.role === "user" ? cue.content : "（对方没有说话。）"].join("\n");
    const content: ContentPart[] = [];
    // a picture she would be looking at, when the cue has one
    if (cue?.image) content.push({ type: "image", source: { type: "base64", media_type: cue.image.mediaType, data: cue.image.data } });
    content.push({ type: "text", text });
    return { system, messages: [{ role: "user", content }] };
}

/** What came back, made safe: anything unclear counts as wanting to speak */
export function readVerdict(value: unknown): Verdict {
    const v = (value && typeof value === "object" ? value : {}) as Partial<Verdict>;
    return { speak: v.speak !== false, why: typeof v.why === "string" ? Array.from(v.why.replace(/\s+/g, " ").trim()).slice(0, 80).join("") : "" };
}
