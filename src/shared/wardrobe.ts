// Sorting the wardrobe by game, then character, and tidy display names for models.
// Pure functions only (no fs), so the Node test runner can load this file directly.

export interface WardrobeItem {
    name: string;
    path: string;
}

/** Where a model goes in the wardrobe: a game, and a character in it (null: we could not tell who she is) */
export interface ModelPlace {
    game: string;
    character: string | null;
    /** Set by hand (「归到…」), not worked out from names */
    manual?: boolean;
}

/** What a PMX / PMD file says about itself in its header */
export interface PmxInfo {
    name: string;
    nameEn: string;
    comment: string;
}

export interface CharacterGroup<T extends WardrobeItem = WardrobeItem> {
    /** null: models of this game whose character we could not tell */
    character: string | null;
    /** Short label inside the group, e.g. 辉耀 疾速耀星 */
    items: { item: T; label: string }[];
}

export interface GameGroup<T extends WardrobeItem = WardrobeItem> {
    game: string;
    /** Characters in the game's roster order (ones set by hand after them), the null group last */
    characters: CharacterGroup<T>[];
    total: number;
}

export const PHROLOVA = "弗洛洛";
/** Her game */
export const WUTHERING_WAVES = "鸣潮";
/** A model in the wardrobe's 「鸣潮 → 弗洛洛」: one she may wear at home */
export const isPhrolovaPlace = (p: ModelPlace): boolean => p.game === WUTHERING_WAVES && p.character === PHROLOVA;
/** Models we cannot place in any game */
export const OTHER_GAME = "其他";

interface CharacterDef {
    character: string;
    /** Other ways people write her name (Chinese, pinyin, nicknames) */
    aliases: string[];
    /** Her forms / outfits that are named on their own (尘白禁区 型号: 辉耀, 咎冠…) */
    forms: string[];
    /** Latin-letter names, matched as whole words (Phrolova_Hooded.pmx) */
    en: string[];
}

interface GameDef {
    game: string;
    /** Words that say a file is from this game (in its folders or in the PMX's own name and comment) */
    keywords: string[];
    characters: CharacterDef[];
}

/** One character: "中文名|别名,别名|型号,型号|english,english" (empty parts may be left out) */
const roster = (lines: string): CharacterDef[] =>
    lines
        .trim()
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
            const [character, aliases = "", forms = "", en = ""] = l.split("|");
            const list = (s: string): string[] => s.split(",").map((x) => x.trim()).filter(Boolean);
            return { character: character!.trim(), aliases: list(aliases), forms: list(forms), en: list(en) };
        });

/**
 * Games and their characters. Order here = order in the wardrobe (鸣潮 first, 弗洛洛 first in it). A character's
 * 型号 / outfit names place a model too (尘白禁区 models are often named only by them).
 * Rosters as of 2026-12 (鸣潮 3.x, 绝区零 2.x/3.x, 原神 6.x, 星穹铁道 3.x); one missing is not a problem: its models
 * land in the game's 「没认出是谁」 group, or under 其他, and can be placed by hand.
 */
const GAME_DEFS: GameDef[] = [
    {
        game: "鸣潮",
        keywords: ["鸣潮", "鳴潮", "wuthering waves", "wutheringwaves", "wuwa", "库洛", "kuro games", "kurogame"],
        characters: roster(`
            弗洛洛|フロロ||phrolova
            漂泊者|||
            今汐|||jinhsi
            长离|長離||changli
            忌炎|||jiyan
            吟霖|||yinlin
            卡卡罗|||calcharo
            安可|||
            凌阳|||lingyang
            鉴心|||jianxin
            维里奈|||verina
            白芷|||baizhi
            散华|||sanhua
            炽霞|||chixia
            秧秧|||yangyang
            秋水|||aalto
            丹瑾|||danjin
            桃祈|||taoqi
            渊武|||yuanwu
            莫特斐|||mortefi
            折枝|||zhezhi
            相里要|||xiangli yao,xiangliyao
            守岸人|||shorekeeper
            椿|||camellya
            灯灯|||
            釉瑚|||youhu
            珂莱塔|||carlotta
            洛可可|||roccia
            菲比|||
            布兰特|||brant
            坎特蕾拉|||cantarella
            赞妮|||zani
            夏空|||ciaccona
            卡提希娅|||cartethyia
            露帕|||lupa
            尤诺|||iuno
            奥古斯塔|||
            嘉贝莉娜|||galbrena
            仇远|||qiuyuan
            千咲|||chisa
            卜灵|||buling
            琳奈|||lynae
            莫宁|莫妮||mornye
            爱弥斯|||aemeath
            陆·赫斯|陆赫斯||luuk herssen
        `)
    },
    {
        game: "尘白禁区",
        keywords: ["尘白禁区", "塵白禁區", "尘白", "snowbreak", "西山居", "seasun"],
        // roster order (numbers 001–018 first, then later ones); source: wiki.biligame.com/sonw/角色 (2026-12-06)
        characters: roster(`
            安卡希雅||辉夜,时之重奏,不予显示|
            里芙||狂猎,无限之视|lyfe
            妮塔||悸响,四手
            芙提雅||缄默,小太阳,炬芯,驰掣,大老师
            茉莉安||霄鹰,雨燕,幽潮,绷带小姐
            晴||藏锋,旧日王牌,霆光
            琴诺||悖谬
            芬妮||澄意,辉耀,黄金狮子,咎冠|fenny
            肴||冬至,夜天光
            恩雅||澜风,羽蜕
            猫汐尔||莲驱,猫猫,溯影
            瑟瑞斯|瑟瑞思,seruisi|瞬刻,悠游,小金鱼
            辰星||琼弦,云篆
            凯茜娅|凯茜雅|蓝闪,狂诗,朝翼
            伊切尔||豹豹
            苔丝|taisi|绮幻,魔术师
            薇蒂雅||龙舌兰,天鹅座
            胧嫣||瑞狐
            卜卜|bobo|小天师,灵鉴
            克罗瑞娜||绯月
            米娅||星彩
            奈莉德||冥河代理人
        `)
    },
    {
        game: "绝区零",
        keywords: ["绝区零", "絕區零", "zenless", "zzz"],
        characters: roster(`
            蕾米埃尔|蕾米||remielle
            星见雅|雅||miyabi
            仪玄|||yixuan
            妮可|||
            安比|||anby
            比利|||
            猫又|猫宫又奈||nekomata
            可琳|||
            安东|||
            格莉丝|||
            珂蕾妲|||koleda
            艾莲|||
            莱卡恩|||lycaon
            丽娜|||
            朱鸢|||zhu yuan,zhuyuan
            青衣|||qingyi
            苍角|||soukaku
            简|简·杜,简杜||
            赛斯|||
            柏妮思|||burnice
            凯撒|||
            莱特|||
            浅羽悠真|悠真||harumasa
            月城柳|柳||yanagi
            伊芙琳|||
            耀嘉音|||astra yao
            薇薇安|||
            波可娜|||pulchra
            扳机|||
            雨果|||
            橘福福|||ju fufu
            潘引壶|||pan yinhu
            柚叶|浮波柚叶||yuzuha
            爱丽丝|||
            席德|||
            奥菲丝|||orphie
            叶瞬光|||ye shunguang
            狛野真斗|||manato
            般岳|||banyue
            伊德海莉|||yidhari
        `)
    },
    {
        game: "原神",
        keywords: ["原神", "genshin"],
        characters: roster(`
            荧|||lumine
            派蒙|||paimon
            安柏|||
            凯亚|||kaeya
            丽莎|||
            琴|||
            迪卢克|||diluc
            温迪|||venti
            可莉|||klee
            芭芭拉|||
            雷泽|||
            香菱|||xiangling
            北斗|||beidou
            行秋|||xingqiu
            凝光|||ningguang
            菲谢尔|||fischl
            班尼特|||bennett
            诺艾尔|||noelle
            重云|||chongyun
            砂糖|||sucrose
            莫娜|||
            刻晴|||keqing
            七七|||qiqi
            达达利亚|||tartaglia,childe
            钟离|||zhongli
            辛焱|||xinyan
            迪奥娜|||diona
            阿贝多|||
            甘雨|||ganyu
            魈|||
            胡桃|||hu tao,hutao
            罗莎莉亚|||rosaria
            烟绯|||yanfei
            优菈|||eula
            枫原万叶|万叶||kazuha
            神里绫华|绫华||ayaka
            宵宫|||yoimiya
            早柚|||
            雷电将军|雷神,雷电影||raiden
            九条裟罗|裟罗||
            珊瑚宫心海|心海||kokomi
            托马|||thoma
            荒泷一斗|一斗||itto
            五郎|||gorou
            云堇|||yun jin
            申鹤|||shenhe
            八重神子|八重||yae miko
            神里绫人|绫人||ayato
            夜兰|||yelan
            久岐忍|||kuki shinobu
            鹿野院平藏|平藏||heizou
            提纳里|||tighnari
            柯莱|||collei
            多莉|||
            赛诺|||cyno
            坎蒂丝|||
            妮露|||nilou
            纳西妲|草神||nahida
            莱依拉|||
            流浪者|散兵||scaramouche
            珐露珊|||faruzan
            瑶瑶|||yaoyao
            艾尔海森|||alhaitham
            迪希雅|||dehya
            米卡|||
            卡维|||kaveh
            白术|||baizhu
            绮良良|||kirara
            林尼|||lyney
            琳妮特|||lynette
            菲米尼|||freminet
            那维莱特|||neuvillette
            莱欧斯利|||wriothesley
            夏洛蒂|||
            芙宁娜|芙卡洛斯,水神||furina
            夏沃蕾|||chevreuse
            娜维娅|||navia
            嘉明|||
            闲云|||xianyun
            千织|||chiori
            阿蕾奇诺|||arlecchino
            赛索斯|||sethos
            克洛琳德|||clorinde
            希格雯|||sigewinne
            艾梅莉埃|||
            卡齐娜|||kachina
            基尼奇|||kinich
            玛拉妮|||mualani
            希诺宁|||xilonen
            恰斯卡|||chasca
            欧洛伦|||ororon
            玛薇卡|火神||mavuika
            茜特菈莉|||citlali
            蓝砚|||lan yan
            梦见月瑞希|瑞希||mizuki
            伊安珊|||iansan
            瓦雷莎|||varesa
            爱可菲|||escoffier
            伊法|||
            丝柯克|||skirk
            塔利雅|||
            菈乌玛|||lauma
            菲林斯|||flins
            奈芙尔|||nefer
            爱诺|||aino
            哥伦比娅|||columbina
            杜林|||durin
            雅珂达|||jahoda
        `)
    },
    {
        game: "崩坏：星穹铁道",
        keywords: ["星穹铁道", "星穹鐵道", "星铁", "star rail", "starrail", "hsr"],
        characters: roster(`
            开拓者|星,穹||trailblazer,stelle,caelus
            三月七|||march 7th,march7th
            丹恒|||dan heng
            丹恒·饮月|饮月||imbibitor lunae
            姬子|||himeko
            瓦尔特|||
            布洛妮娅|||bronya
            希儿|||seele
            克拉拉|||
            杰帕德|||gepard
            彦卿|||yanqing
            白露|||bailu
            景元|||jing yuan
            刃|||
            卡芙卡|||kafka
            银狼|||
            罗刹|||luocha
            符玄|||fu xuan
            镜流|||jingliu
            托帕|||
            藿藿|||huohuo
            阮·梅|阮梅||ruan mei
            真理医生|||dr. ratio,dr ratio
            黑天鹅|||
            花火|||
            黄泉|||acheron
            砂金|||aventurine
            知更鸟|||
            流萤|萨姆||
            翡翠|||
            飞霄|||feixiao
            云璃|||yunli
            灵砂|||lingsha
            乱破|||rappa
            星期日|||
            忘归人|||
            大黑塔|||the herta
            黑塔|||herta
            阿格莱雅|||aglaea
            缇宝|||tribbie
            万敌|||mydei
            遐蝶|||castorice
            那刻夏|||anaxa
            赛飞儿|||
            白厄|||phainon
            风堇|||hyacine
            刻律德菈|||cerydra
            海瑟音|||hysilens
            昔涟|||cyrene
            长夜月|||evernight
            停云|||tingyun
            驭空|||yukong
            寒鸦|||hanya
            雪衣|||xueyi
            桂乃芬|||guinaifen
            素裳|||sushang
            青雀|||qingque
            玲可|||
            艾丝妲|||
            娜塔莎|||
            佩拉|||pela
            虎克|||
            卢卡|||
            米沙|||
            加拉赫|||
            桑博|||sampo
            银枝|||argenti
            椒丘|||jiaoqiu
            貊泽|||moze
            波提欧|||boothill
        `)
    },
    {
        game: "崩坏3",
        keywords: ["崩坏3", "崩坏三", "崩坏3rd", "崩壊3rd", "honkai impact", "honkai3"],
        characters: roster(`
            琪亚娜|||kiana
            雷电芽衣|芽衣||raiden mei
            布洛妮娅|||bronya
            德丽莎|||
            爱莉希雅|||elysia
            符华|||fu hua
            丽塔|||
            卡莲|||kallen
            姬子|||himeko
            希儿|||seele
            幽兰黛尔|||durandal
            八重樱|||yae sakura
            阿波尼亚|||aponia
            伊甸|||
            维尔薇|||vill-v
            格蕾修|||griseo
            梅比乌斯|||mobius
            帕朵菲莉丝|||pardofelis
            千劫|||kalpas
            苏莎娜|||
            薇塔|||
            赫丽娅|||helia
            渡鸦|||
        `)
    }
];

/** The games we know, in wardrobe order, with their characters (for 「归到…」's lists) */
export const GAMES: { game: string; characters: string[] }[] = GAME_DEFS.map((g) => ({ game: g.game, characters: g.characters.map((c) => c.character) }));

/** 尘白禁区's characters with their names and 型号 (kept for older callers) */
export const SNOWBREAK = GAME_DEFS.find((g) => g.game === "尘白禁区")!.characters.map(({ character, aliases, forms }) => ({ character, aliases, forms }));

const GAME_ORDER = new Map(GAME_DEFS.map((g, i) => [g.game, i]));

function parts(path: string): { folders: string[]; folder: string; file: string } {
    const segs = path.split(/[\\/]+/).filter(Boolean);
    const file = (segs.pop() ?? "").replace(/\.(pmx|pmd)$/i, "");
    return { folders: segs, folder: segs[segs.length - 1] ?? "", file };
}

/** Removes download clutter: 【尘白禁区】 tags, "_by_author_hash", version numbers like a1.0 / 2.1 */
export function cleanName(raw: string): string {
    let s = raw;
    s = s.replace(/_by_.*$/i, ""); // 模之屋 download folders: name_by_author_md5
    s = s.replace(/^[【\[](?:尘白禁区|鸣潮|绝区零|原神|崩坏：?星穹铁道|星穹铁道|崩坏3)[】\]]/, "");
    s = s.replace(/(?:ver|v)?a?\d+(?:\.\d+)+/gi, ""); // a1.0, 2.1, v1.2
    s = s.replace(/(?<=[\p{Script=Han}])\d+$/u, ""); // 循风谍舞25
    s = s.replace(/[【】]/g, " "); // 【芙宁娜_荒】材质分离
    s = s.replace(/[_\s-]+pmx$/i, ""); // 蕾米埃尔_PMX (folders we made)
    s = s.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
    return s.replace(/[-\s]+$/, "");
}

/** Folders that hold all kinds of things: never a model's name */
const PLAIN_FOLDERS = new Set(["downloads", "下载", "desktop", "桌面", "documents", "文稿", "models", "model", "模型", "pmx"]);

const hasHan = (s: string): boolean => /\p{Script=Han}/u.test(s);
const isHan = (ch: string | undefined): boolean => !!ch && /\p{Script=Han}/u.test(ch);
const isLetter = (ch: string | undefined): boolean => !!ch && /[a-z]/.test(ch);

/** A readable name for a model, from its folder and file names */
export function displayName(path: string): string {
    const { folder: rawFolder, file: rawFile } = parts(path);
    // a model loose in 下载 / 桌面: the folder says nothing about it
    const folder = PLAIN_FOLDERS.has(rawFolder.toLowerCase()) ? "" : cleanName(rawFolder);
    const file = cleanName(rawFile);
    if (!folder) return file || rawFile;
    if (!file || !hasHan(file)) return folder; // bobo2.1, taisi-yaosi
    if (!hasHan(folder)) return file; // models/芬妮.pmx
    const bare = (x: string): string => x.replace(/[-\s·]+/g, "");
    if (bare(file).includes(bare(folder))) return file; // 晴-霆光 清光虔愿 / 晴-霆光 清光虔愿丝袜
    if (bare(folder).includes(bare(file))) return folder; // 芙提雅-大老师 / 大老师1.0
    // neither holds the other: the file name says more, unless it is too short to mean anything (芬妮泳装 / 芬妮)
    return [...file].length >= 4 ? file : folder;
}

/** Who made it (from "_by_author_" download folders) or which version, to tell two same-named models apart */
export function sourceHint(path: string): string {
    const { folder, file } = parts(path);
    const by = /_by_([^_]+)/.exec(folder)?.[1];
    if (by) return by;
    const ver = /a?\d+(?:\.\d+)+/i.exec(file)?.[0];
    return ver ?? file;
}

const fold = (s: string): string => s.normalize("NFKC").toLowerCase();

/**
 * Where `name` first appears in `hay` as a name: a single Chinese character only on its own (晴-循风谍舞, not 初晴金雪),
 * Latin names only as whole words (Phrolova_Hooded, not "encores"). -1 when it does not.
 */
function findName(hay: string, name: string): number {
    const n = fold(name);
    if (!n) return -1;
    const latin = /^[a-z0-9 .\-·]+$/.test(n);
    const single = [...n].length === 1 && isHan(n);
    for (let at = hay.indexOf(n); at >= 0; at = hay.indexOf(n, at + 1)) {
        const before = hay[at - 1];
        const after = hay[at + n.length];
        if (latin && (isLetter(before) || isLetter(after))) continue;
        if (single && (isHan(before) || isHan(after))) continue;
        return at;
    }
    return -1;
}

interface Match {
    game: string;
    character: string;
    at: number;
    len: number;
}

/** The character named earliest in `hay`, per game (a longer name wins a tie: 八重樱 over 八重, 丹恒·饮月 over 丹恒) */
function matchCharacters(hay: string): Map<string, Match> {
    const best = new Map<string, Match>();
    for (const g of GAME_DEFS) {
        for (const c of g.characters) {
            for (const n of [c.character, ...c.aliases, ...c.forms, ...c.en]) {
                const at = findName(hay, n);
                if (at < 0) continue;
                const cur = best.get(g.game);
                if (!cur || at < cur.at || (at === cur.at && n.length > cur.len)) best.set(g.game, { game: g.game, character: c.character, at, len: n.length });
            }
        }
    }
    return best;
}

/** The game a text names (its folders, or the PMX's own name and comment), or null */
function gameNamedIn(hay: string): string | null {
    let best: { game: string; at: number } | null = null;
    for (const g of GAME_DEFS) {
        for (const k of g.keywords) {
            const at = findName(hay, k);
            if (at >= 0 && (!best || at < best.at)) best = { game: g.game, at };
        }
    }
    return best?.game ?? null;
}

/** Of the characters found, the one in the game the files name, else the one named earliest */
function pick(found: Map<string, Match>, hint: string | null): Match | null {
    if (hint && found.has(hint)) return found.get(hint)!;
    let best: Match | null = null;
    for (const m of found.values()) {
        // GAME_DEFS order breaks ties (布洛妮娅: 星穹铁道 before 崩坏3 unless the files say 崩坏3)
        if (!best || m.at < best.at || (m.at === best.at && m.len > best.len)) best = m;
    }
    return best;
}

/**
 * Which game and character a model is: set by hand wins; then the names in its folder and file (the character's name,
 * nickname or 型号); then the name inside the PMX. Which game the files say (a 鸣潮 folder, 「尘白禁区」 in the PMX
 * comment) settles names two games share, and places a model whose character we do not know under its game.
 */
export function placeOf(path: string, info?: PmxInfo | null, manual?: { game: string; character: string | null } | null): ModelPlace {
    if (manual && manual.game.trim()) return { game: manual.game.trim(), character: manual.character?.trim() || null, manual: true };
    const { folders, folder, file } = parts(path);
    const named = fold(`${folder}/${file}`);
    const inside = info ? fold(`${info.name}/${info.nameEn}`) : "";
    // a game's name may sit a few folders up (下载/鸣潮/弗洛洛/弗洛洛.pmx), or only in the PMX's comment
    const hint = gameNamedIn(fold([...folders.slice(-3), file].join("/"))) ?? (info ? gameNamedIn(fold(`${info.name}/${info.nameEn}/${info.comment}`)) : null);
    const who = pick(matchCharacters(named), hint) ?? (inside ? pick(matchCharacters(inside), hint) : null);
    if (who) return { game: who.game, character: who.character };
    return { game: hint ?? OTHER_GAME, character: null };
}

/** Which character a model is, from its folder and file names only; null when we cannot tell */
export function characterOf(path: string): { game: string; character: string } | null {
    const p = placeOf(path);
    return p.character ? { game: p.game, character: p.character } : null;
}

/** Label inside a character's group: her name and the game's are dropped (芬妮-辉耀 疾速耀星 → 辉耀 疾速耀星) */
export function labelInGroup(name: string, character: string | null, game?: string): string {
    let rest = name;
    // a leading game name (鸣潮 弗洛洛 港风ver → 弗洛洛 港风ver)
    const g = GAME_DEFS.find((x) => x.game === game);
    for (const k of [game ?? "", ...(g?.keywords ?? [])].filter((k) => hasHan(k))) {
        if (rest.startsWith(k)) {
            const left = rest.slice(k.length).replace(/^[-\s·_]+/, "");
            if (left) rest = left;
            break;
        }
    }
    if (!character) return rest;
    const c = g?.characters.find((x) => x.character === character);
    for (const n of [character, ...(c?.aliases ?? [])]) {
        if (rest.startsWith(n)) {
            const left = rest.slice(n.length).replace(/^[-\s·_]+/, "");
            if (!left) return "默认";
            return /^[（(]/.test(left) ? `默认${left}` : left; // 克罗瑞娜（变身后形态）
        }
    }
    return rest;
}

/**
 * Splits the wardrobe into games (鸣潮 first, then the games we know in order, then games set by hand, 其他 last), and
 * each game into characters (roster order, then ones set by hand, then the ones we could not tell).
 */
export function groupByGame<T extends WardrobeItem & { place: ModelPlace }>(items: T[]): GameGroup<T>[] {
    const games = new Map<string, Map<string | null, { item: T; label: string }[]>>();
    for (const item of items) {
        const { game, character } = item.place;
        let chars = games.get(game);
        if (!chars) games.set(game, (chars = new Map()));
        let list = chars.get(character);
        if (!list) chars.set(character, (list = []));
        list.push({ item, label: labelInGroup(displayName(item.path), character, game) });
    }
    const zh = (a: string, b: string): number => a.localeCompare(b, "zh-Hans-CN");
    const gameRank = (g: string): number => (g === OTHER_GAME ? 1e6 : (GAME_ORDER.get(g) ?? 1e3));
    const out: GameGroup<T>[] = [];
    for (const [game, chars] of [...games.entries()].sort(([a], [b]) => gameRank(a) - gameRank(b) || zh(a, b))) {
        const order = new Map((GAME_DEFS.find((g) => g.game === game)?.characters ?? []).map((c, i) => [c.character, i]));
        const rank = (c: string | null): number => (c === null ? 1e6 : (order.get(c) ?? 1e3));
        const characters = [...chars.entries()]
            .sort(([a], [b]) => rank(a) - rank(b) || zh(a ?? "", b ?? ""))
            .map(([character, list]) => {
                // her default outfit first, then by name
                list.sort((a, b) => Number(b.label.startsWith("默认")) - Number(a.label.startsWith("默认")) || zh(a.label, b.label));
                markSameNames(list);
                return { character, items: list };
            });
        out.push({ game, characters, total: characters.reduce((n, c) => n + c.items.length, 0) });
    }
    return out;
}

/** What a group is called where games and characters share one line (工坊's model list): 鸣潮 · 弗洛洛 */
export function groupTitle(game: string, character: string | null): string {
    if (character) return game === OTHER_GAME ? character : `${game} · ${character}`;
    return game === OTHER_GAME ? OTHER_GAME : `${game} · 没认出是谁`;
}

/** Two entries with the same label get who made them / their version added, e.g. 澄意 夕晖蜜约（尘白禁区） */
function markSameNames(list: { item: WardrobeItem; label: string }[]): void {
    const count = new Map<string, number>();
    for (const x of list) count.set(x.label, (count.get(x.label) ?? 0) + 1);
    for (const x of list) if (count.get(x.label)! > 1) x.label = `${x.label}（${sourceHint(x.item.path)}）`;
}

/** Folder names never worth scanning for models */
export const SKIP_DIRS = new Set(["node_modules", ".git", "__MACOSX", ".Trash"]);
/**
 * Number of vertices in a PMX file, from its header (the first few KB are enough); null when it is not a PMX file
 * we can read (e.g. an old .pmd).
 */
export function pmxVertexCount(head: Uint8Array): number | null {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const magic = String.fromCharCode(...head.subarray(0, 4));
    if (magic !== "PMX ") return null;
    try {
        const globals = view.getUint8(8);
        let at = 9 + globals;
        for (let i = 0; i < 4; i++) at += 4 + view.getInt32(at, true); // name, English name, comment, English comment
        return view.getInt32(at, true);
    } catch {
        return null; // header longer than what was read
    }
}

/**
 * The model's own name, English name and comment, from the start of a PMX (or PMD) file; null when it is neither.
 * A comment cut off by the end of `head` is kept as far as it goes.
 */
export function pmxInfo(head: Uint8Array): PmxInfo | null {
    const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
    const magic = String.fromCharCode(...head.subarray(0, 4));
    const clean = (s: string, max: number): string => s.replace(/\0+$/, "").replace(/\r\n?/g, "\n").slice(0, max).trim();
    try {
        if (magic === "PMX ") {
            const globals = view.getUint8(8);
            const utf16 = view.getUint8(9) === 0;
            const decoder = new TextDecoder(utf16 ? "utf-16le" : "utf-8");
            let at = 9 + globals;
            const text = (): string => {
                if (at + 4 > head.byteLength) return "";
                const len = view.getInt32(at, true);
                const start = at + 4;
                at = start + Math.max(0, len);
                if (len <= 0) return "";
                let end = Math.min(start + len, head.byteLength);
                if (utf16 && (end - start) % 2) end--;
                return decoder.decode(head.subarray(start, end));
            };
            const name = text();
            const nameEn = text();
            const comment = text();
            return { name: clean(name, 200), nameEn: clean(nameEn, 200), comment: clean(comment, 4000) };
        }
        if (magic.startsWith("Pmd")) {
            const sjis = new TextDecoder("shift_jis");
            const field = (from: number, len: number): string => {
                const bytes = head.subarray(from, Math.min(from + len, head.byteLength));
                const zero = bytes.indexOf(0);
                return sjis.decode(zero >= 0 ? bytes.subarray(0, zero) : bytes);
            };
            return { name: clean(field(7, 20), 200), nameEn: "", comment: clean(field(27, 256), 4000) };
        }
    } catch {
        // a header we cannot read
    }
    return null;
}

/** One row of the 「管理模型」 window */
export interface ModelsWindowItem {
    name: string;
    path: string;
    place: ModelPlace;
    missing: boolean;
    /** The pet wears it now */
    wearing: boolean;
    /** Someone on the workshop's stage wears it */
    onStage: boolean;
}

export interface ModelsWindowState {
    items: ModelsWindowItem[];
    /** Games and characters to offer in 「归到…」 (the known rosters, plus games and characters set by hand) */
    games: { game: string; characters: string[] }[];
}

/** The rosters plus whatever was set by hand, for 「归到…」 */
export function gameChoices(items: { place: ModelPlace }[]): { game: string; characters: string[] }[] {
    const out = GAMES.map((g) => ({ game: g.game, characters: [...g.characters] }));
    for (const { place } of items) {
        let g = out.find((x) => x.game === place.game);
        if (!g) out.push((g = { game: place.game, characters: [] }));
        if (place.character && !g.characters.includes(place.character)) g.characters.push(place.character);
    }
    if (!out.some((g) => g.game === OTHER_GAME)) out.push({ game: OTHER_GAME, characters: [] });
    return out;
}
