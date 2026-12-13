// After a conversation ends, one Claude call folds it into her memory: it rewrites 关于你, 我们的关系, 我的心事 and
// 我的爱好, and writes (or extends) the diary of each day the conversation touched. Old versions go to 备份/.
// She is asked to judge as a person would: what she is sure of, what she guesses, what she doubts.
// She may also change her signature, say she wants a new avatar (the program decides when), look again at her mood,
// and change the flowers on her dressing table (shared/flowers.ts).
import { type LogEntry, type ModelId, withPicture, worthRemembering } from "../../shared/chat";
import { agoWords, flowerWords, parseFlowerChoice } from "../../shared/flowers";
import { isRelStage } from "../../shared/presets";
import { dayKey, type MemoryStore } from "./memory";
import { characterText, formatTime, type SystemBlock } from "./prompt";
import type { ChatProvider } from "./provider";
import type { TokenUsage } from "./usage";

export interface ConsolidationResult {
    profile: string;
    relationship: string;
    thoughts: string;
    hobbies: string;
    diaries: { day: string; text: string }[];
    /** A new signature, or "" to keep it */
    signature: string;
    /** Why she wants a new avatar, or "" */
    avatar_wish: string;
    /** Her mood now that she has thought it over (「懒得理他，2，又熬到三点」 / 「平常」), or "" to leave it */
    mood?: string;
    /** What she wants to look at on her next outing, or "" */
    outing_wish?: string;
    /** How close you two are now (初识/熟悉/亲近/很亲近), or "" to leave it */
    stage?: string;
    /** The flowers she puts on her dressing table (「满天星：这几天总下雨……」), or "" to leave them */
    flowers?: string;
}

/** What the program does with beyond the memory files: her signature and avatar */
export interface ConsolidationExtras {
    signature: string;
    avatarWish: string;
    /** "" = her mood stays as it is */
    mood: string;
    /** "" = no new wish for her next outing */
    outingWish: string;
    /** The stage she settled on, or "" when it stayed the same */
    stage: string;
}

export const CONSOLIDATION_SCHEMA = {
    type: "object",
    properties: {
        profile: { type: "string", description: "关于你.md 的完整新内容（Markdown）" },
        relationship: { type: "string", description: "我们的关系.md 的完整新内容（Markdown）" },
        thoughts: { type: "string", description: "我的心事.md 的完整新内容（Markdown）" },
        hobbies: { type: "string", description: "我的爱好.md 的完整新内容（Markdown）" },
        signature: { type: "string", description: "新的个性签名；不换就留空" },
        avatar_wish: { type: "string", description: "想换头像的理由；不想换就留空" },
        mood: { type: "string", description: "回想之后你现在的心情：「词，强弱，原因」或「平常」；不变就留空" },
        outing_wish: { type: "string", description: "下次出门上网最想看的，一句话；没有就留空" },
        stage: { type: "string", enum: ["", "初识", "熟悉", "亲近", "很亲近"], description: "你们现在到了哪一步；不变就留空" },
        flowers: { type: "string", description: "梳妆台上换成什么花：「花名：为什么」；不换就留空" },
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
    required: ["profile", "relationship", "thoughts", "hobbies", "diaries", "signature", "avatar_wish", "mood", "outing_wish", "stage", "flowers"],
    additionalProperties: false
} as const;

const INSTRUCTIONS = `# 现在要做的事：整理记忆
你是弗洛洛。刚才和对方的一段对话（或者一起度过的一段时间）结束了，现在像真人睡前回想一样，把它整理进你的记忆。
记录里括号中的是当时发生的事，比如对方陪你在书房待了多久、对方专注学习了多久、你在书房里做了什么、你们在观景台一起看了日落。这些是你们一起度过的时间，就算那段时间谁都没说话，也是真实发生过的。
你有自己的判断：对方说的话不一定全信；你会从细节里推测，也会怀疑。按 JSON 格式输出下面这些：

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
   - 你跟对方说了上网看到的事，就写下说了哪件、对方怎么回的。
   - 你们在书房一起待过、对方专注学习过，就写下大概什么时候、多久、学完没有、你那时在做什么（写谱子、看书……），哪怕没说话。
   - 你们在观景台一起看了日落，就写下是哪天、几点落的、天色和海是什么样子、那时你们说了什么、你心里怎么想；第一次一起看要写得清楚些。没看全的（对方来晚了、没看完就走了、下雨没看到）也照实写，在不在意由你。
   - 如果这一天已经有日记，在原有内容上续写或改写成一篇完整的，不要丢掉原来记下的事。
5. hobbies：「我的爱好.md」的完整新内容，你出门上网时照着它找东西看。
   - 保留原来的结构和对方写进去的东西。对方聊起、你也起了好奇的话题，可以加进「最近好奇的」；淡了的可以删。
   - 「我自己」那一节是你对自己的好奇（网上的人怎么写你、怎么说你）：想多看就写具体些，看腻了就删，都由你。
   - 不加关于对方隐私的东西（名字、住址、学校、公司），也不加「不去看的」里的东西。多数时候原样返回。
6. signature：你的个性签名，像聊天软件名字旁边那一行，一句话，不超过 20 字（比如「今日休止。」）。心情变了才换，多数时候留空，表示不换。现在的签名见 <current_signature>。
7. avatar_wish：你想换头像时，写一句为什么（心情变了、关系变了、看腻了）；程序会找几张图给你挑。多数时候留空。
8. mood：回想完这段对话，你现在的心情（现在的见 <current_mood>）。还是那样就留空。变了就用自己的话写「词，强弱 1 到 3，原因」，例如「懒得理他，2，答应早睡又没做到」「有点得意，1，他夸我的曲子」；过去了就写「平常」。生不生气、气多久、消不消气，都由你自己按性格决定，不用因为对方道歉或讨好就消气，也不用硬找理由生气。
9. outing_wish：下次出门上网你最想看的，一句话（爱好里的、聊天里起了好奇的、或者网上的人怎么说你，都行），例如「玩家怎么评价我的新皮肤」。不写对方的名字、住址、学校、公司这些隐私。没有特别想看的就留空。
10. stage：照你刚写的「我们的关系」，你们现在到了哪一步，四选一：初识（刚认识，还有距离）、熟悉（处得来，能开玩笑）、亲近（彼此在意，有点依赖）、很亲近（非常信任，几乎什么都能说）。现在的见 <current_stage>。和「我们的关系」一样变得慢，多数时候留空，表示不变。
11. flowers：卧室梳妆台上插什么花，由你自己决定（能插的、现在插的见 <flowers>）。想换就写「花名：为什么」，例如「满天星：这几天总下雨，想要安静一点的」。花插三四天会蔫，可以换一束新的（同一种也行）；也可以因为心情、天气、季节或者聊到的事换。不换就留空；没有 <flowers> 时也留空。

对话里没有新信息时，profile、relationship、thoughts 和 hobbies 原样返回即可。`;

/** Days a set of log entries belongs to */
function daysOf(entries: LogEntry[]): string[] {
    return [...new Set(entries.map((e) => dayKey(new Date(e.t))))].sort();
}

function transcript(entries: LogEntry[]): string {
    return entries
        .map((e) => {
            const time = formatTime(new Date(e.t));
            if (e.role === "user") return `[${time}] 对方：${withPicture(e.text, e.picture)}`;
            if (e.role === "assistant") return `[${time}] 你${e.proactive ? "（主动开口）" : ""}：${e.text}${e.interrupted ? "（被打断）" : ""}`;
            return `[${time}] （${e.text}）`;
        })
        .join("\n");
}

export function buildConsolidationRequest(
    memory: MemoryStore,
    entries: LogEntry[],
    signature: string | null = null,
    listened: string[] = [],
    mood: string | null = null,
    touches = "",
    doings = ""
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
        "<current_hobbies>",
        memory.readHobbies().trim(),
        "</current_hobbies>",
        "<current_signature>",
        signature?.trim() || "（还没有签名）",
        "</current_signature>",
        "<current_mood>",
        mood?.trim() || "平常，没有特别的心情。",
        "</current_mood>",
        "<current_stage>",
        memory.stage() ?? "初识（还没定过）",
        "</current_stage>",
        ...flowersBlock(memory),
        ...(touches.trim()
            ? [
                  "<touched>",
                  "这段时间对方用鼠标碰过你（程序记的次数，不是对方说的话）。可以写进日记、算进关系，在不在意由你：",
                  touches.trim(),
                  "</touched>"
              ]
            : []),
        ...(doings.trim()
            ? [
                  "<her_doings>",
                  "这段时间你自己做过的事（程序记的，不是对方说的）。值得记的可以写进日记，平常的小事不用写：",
                  doings.trim(),
                  "</her_doings>"
              ]
            : []),
        ...(listened.length
            ? [
                  "<music_heard>",
                  "对方这段时间放过的歌（对方允许你记住）。可以写进日记；常听的、对方说过喜欢的，可以记进「关于你」。不用每首都写。",
                  ...listened.slice(0, 40).map((l) => `- ${l}`),
                  "</music_heard>"
              ]
            : []),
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

/** Her flowers, when her bedroom has told which she can have: those, and what is in the vase now */
function flowersBlock(memory: MemoryStore): string[] {
    const { choices, pick, days } = memory.flowers();
    if (!choices.length) return [];
    const mine = pick && choices.includes(pick.kind) ? pick : null;
    const current = mine
        ? `现在插的是${flowerWords(mine.kind)}，${agoWords(days)}你自己挑的${mine.why ? `（${mine.why}）` : ""}。`
        : `现在插的是${flowerWords(choices[0]!)}，是先摆上的，你还没自己挑过。`;
    return ["<flowers>", `卧室梳妆台上的花由你自己挑，能插的有：${choices.join("、")}。`, current, "</flowers>"];
}

/** Writes what came back; anything empty or for a day that wasn't asked about is ignored */
export function applyConsolidation(memory: MemoryStore, result: ConsolidationResult, days: string[]): void {
    const profile = result.profile?.trim();
    if (profile) memory.writeProfile((profile.startsWith("#") ? profile : `# 关于你\n\n${profile}`) + "\n");
    const relationship = result.relationship?.trim();
    if (relationship) memory.writeRelationship((relationship.startsWith("#") ? relationship : `# 我们的关系\n\n${relationship}`) + "\n");
    const thoughts = result.thoughts?.trim();
    if (thoughts) memory.writeThoughts((thoughts.startsWith("#") ? thoughts : `# 我的心事\n\n${thoughts}`) + "\n");
    const hobbies = result.hobbies?.trim();
    if (hobbies) memory.writeHobbies((hobbies.startsWith("#") ? hobbies : `# 我的爱好\n\n${hobbies}`) + "\n");
    for (const d of result.diaries ?? []) {
        const text = d.text?.trim();
        if (!text || !days.includes(d.day)) continue;
        memory.writeDiary(d.day, (text.startsWith("#") ? text : `# ${d.day}\n\n${text}`) + "\n");
    }
}

/**
 * Folds every log entry not yet in memory into it. Returns the tokens spent and what she said about her signature
 * and avatar, or null when there was nothing worth a call (nothing said to her and no time spent together since last time).
 */
export async function consolidate(
    memory: MemoryStore,
    provider: ChatProvider,
    model: ModelId,
    signature: string | null = null,
    listened: string[] = [],
    mood: string | null = null,
    signal?: AbortSignal,
    /** The touches since last time, in words (「12-10：摸头 12 次、牵手 3 次」) */
    touches = "",
    /** What she did by herself since last time, a line each (shared/doings.ts) */
    doings = ""
): Promise<{ usage: TokenUsage; extras: ConsolidationExtras; flowers: string } | null> {
    const entries = memory.unconsolidated();
    if (entries.length === 0) return null;
    const upTo = entries[entries.length - 1]!.t;
    if (!worthRemembering(entries)) {
        // Only things she said on her own: nothing new to learn
        memory.markConsolidated(upTo);
        return null;
    }
    const req = buildConsolidationRequest(memory, entries, signature, listened, mood, touches, doings);
    const { value, usage } = await provider.json<ConsolidationResult>({
        model,
        system: req.system,
        messages: [{ role: "user", content: req.user }],
        schema: CONSOLIDATION_SCHEMA as unknown as Record<string, unknown>,
        signal,
        // careful work: a model whose thinking can be switched off (Qwen) thinks for this one
        deep: true
    });
    applyConsolidation(memory, value, req.days);
    const stage = isRelStage(value.stage) ? value.stage : "";
    if (stage) memory.setStage(stage);
    const flowers = parseFlowerChoice(value.flowers, memory.flowers().choices);
    if (flowers) memory.pickFlowers(flowers.kind, flowers.why);
    memory.markConsolidated(upTo);
    const one = (v: unknown, n: number): string => (typeof v === "string" ? Array.from(v.replace(/\s+/g, " ").trim()).slice(0, n).join("") : "");
    return {
        usage,
        extras: { signature: one(value.signature, 24), avatarWish: one(value.avatar_wish, 80), mood: one(value.mood, 60), outingWish: one(value.outing_wish, 60), stage },
        flowers: flowers ? `${flowers.kind}${flowers.why ? `：${flowers.why}` : ""}` : ""
    };
}
