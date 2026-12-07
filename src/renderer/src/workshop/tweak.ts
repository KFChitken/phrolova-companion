// 边播边调: while a motion from a file is on someone (playing or paused), her face can still be changed and she can
// still be moved and turned. What is changed stays with that play of it (her row of the timeline), on top of the
// motion: an expression set here takes the place of the motion's own for that expression, and her spot on the stage
// carries her whole dance. The motion's file is never changed; 「存进这个动作」 keeps the changes beside it
// (「<动作> 调整.json」) and they come back whenever it is opened. Each change of the face is one undo step.
import type { CompanionApi } from "../../../preload/index";
import type { Placement } from "../../../shared/cast";
import { emptyTweak, type SavedTweak } from "../../../shared/workshop";
import type { Actor, Cast } from "./cast";
import type { TimelineUi } from "./timelineUi";

type WorkshopApi = CompanionApi["workshop"];

const MAX_UNDO = 100;

/** Someone's changes on top of her file motion */
export interface TweakState {
    /** Expressions set by hand (0–1): each overrides the motion's own */
    morphs: Record<string, number>;
    /** She was moved or turned while it was on her */
    moved: boolean;
    undo: Record<string, number>[];
    redo: Record<string, number>[];
    /** What 「存进这个动作」 kept last (to tell whether there is something new to keep) */
    kept: string;
}

export const newTweak = (): TweakState => ({ morphs: {}, moved: false, undo: [], redo: [], kept: "" });

const sameMorphs = (a: Record<string, number>, b: Record<string, number>): boolean => {
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Math.abs((b[k] ?? -1) - a[k]!) < 1e-4);
};

export interface TweakDeps {
    api: WorkshopApi;
    cast: Cast;
    timeline: () => TimelineUi | null;
    /** The face / pose tabs and the undo buttons show it */
    changed: () => void;
}

export class Tweaks {
    private start: Record<string, number> | null = null;

    constructor(private deps: TweakDeps) {}

    /** The selected person has a motion from a file on her: the face tab and her ring change it */
    active(a: Actor | null = this.deps.cast.selected): a is Actor {
        return !!a?.rig && !!a.fileMotion;
    }

    morphs(a: Actor | null = this.deps.cast.selected): Record<string, number> {
        return this.active(a) ? a.tweak.morphs : {};
    }

    /** Something changed that 「存进这个动作」 has not kept */
    unsaved(a: Actor | null = this.deps.cast.selected): boolean {
        if (!this.active(a)) return false;
        const now = this.toSave(a);
        return a.tweak.kept ? JSON.stringify(now) !== a.tweak.kept : !emptyTweak(now);
    }

    /** Anything changed on top of it */
    any(a: Actor | null = this.deps.cast.selected): boolean {
        return this.active(a) && (Object.keys(a.tweak.morphs).length > 0 || a.tweak.moved);
    }

    // ---------- the face ----------

    begin(): void {
        const a = this.deps.cast.selected;
        if (this.active(a) && !this.start) this.start = { ...a.tweak.morphs };
    }

    set(name: string, w: number): void {
        const a = this.deps.cast.selected;
        if (!this.active(a)) return;
        const next = { ...a.tweak.morphs };
        if (w > 1e-4) next[name] = Math.min(1, w);
        else delete next[name];
        this.apply(a, next);
    }

    /** Several at once (a preset of the face tab): they are added to what was set */
    setMany(morphs: Record<string, number>): void {
        const a = this.deps.cast.selected;
        if (!this.active(a)) return;
        const next = { ...a.tweak.morphs };
        for (const [k, w] of Object.entries(morphs)) {
            if (w > 1e-4) next[k] = Math.min(1, w);
            else delete next[k];
        }
        this.apply(a, next);
    }

    end(): void {
        const a = this.deps.cast.selected;
        const start = this.start;
        this.start = null;
        if (!this.active(a) || !start || sameMorphs(start, a.tweak.morphs)) return;
        a.tweak.undo.push(start);
        if (a.tweak.undo.length > MAX_UNDO) a.tweak.undo.shift();
        a.tweak.redo = [];
        this.deps.changed();
    }

    /** 清掉调整: her face goes back to the motion's own (one undo step); her spot stays */
    clearFace(): void {
        this.begin();
        const a = this.deps.cast.selected;
        if (this.active(a)) this.apply(a, {});
        this.end();
    }

    get canUndo(): boolean {
        const a = this.deps.cast.selected;
        return this.active(a) && a.tweak.undo.length > 0;
    }
    get canRedo(): boolean {
        const a = this.deps.cast.selected;
        return this.active(a) && a.tweak.redo.length > 0;
    }

    undo(what: "undo" | "redo"): void {
        const a = this.deps.cast.selected;
        if (!this.active(a)) return;
        const from = what === "undo" ? a.tweak.undo : a.tweak.redo;
        const to = what === "undo" ? a.tweak.redo : a.tweak.undo;
        const prev = from.pop();
        if (!prev) return;
        to.push({ ...a.tweak.morphs });
        this.apply(a, prev);
        this.deps.changed();
    }

    private apply(a: Actor, morphs: Record<string, number>): void {
        a.tweak.morphs = morphs;
        a.rig?.setTweak(morphs);
        // paused: the motion's own expressions come back only when its frame is worked out again
        const t = this.deps.timeline();
        if (t && !t.playing) t.refresh();
        this.deps.changed();
    }

    // ---------- her spot ----------

    /** She was moved or turned while her motion was on */
    moved(a: Actor): void {
        if (!this.active(a) || a.tweak.moved) return;
        a.tweak.moved = true;
        this.deps.changed();
    }

    // ---------- a new motion on her ----------

    /**
     * A motion from a file came on her (`same`: the same one again, a face file put on top: the changes stay), or
     * went. What was kept for it comes back (moving her there, if a spot was kept).
     */
    motionChanged(a: Actor, same: boolean): void {
        if (same && a.fileMotion) return;
        const saved = a.fileMotion?.tweak ?? null;
        a.tweak = newTweak();
        if (saved && a.fileMotion) {
            a.tweak.morphs = { ...saved.morphs };
            a.tweak.kept = JSON.stringify(this.normal(saved));
            if (saved.place) this.deps.cast.setPlace(a, saved.place);
            a.tweak.moved = !!saved.place;
        }
        a.rig?.setTweak(a.fileMotion ? a.tweak.morphs : null);
        this.deps.changed();
    }

    /** Put back as they were (撤销「还原」) */
    restore(a: Actor, t: TweakState): void {
        a.tweak = t;
        a.rig?.setTweak(a.fileMotion ? t.morphs : null);
    }

    // ---------- 存进这个动作 ----------

    private toSave(a: Actor): SavedTweak {
        const place: Placement | undefined = a.tweak.moved ? { ...a.member.place } : undefined;
        return this.normal({ morphs: a.tweak.morphs, ...(place ? { place } : {}) });
    }

    private normal(t: SavedTweak): SavedTweak {
        const morphs: Record<string, number> = {};
        for (const k of Object.keys(t.morphs).sort()) morphs[k] = Math.round(t.morphs[k]! * 1000) / 1000;
        return t.place ? { morphs, place: { x: t.place.x, z: t.place.z, yaw: t.place.yaw } } : { morphs };
    }

    /** Whether this motion can keep changes (one of 动作's files: its ref is known) */
    canSave(a: Actor | null = this.deps.cast.selected): boolean {
        return this.active(a) && !!a.fileMotion!.ref;
    }

    /** 「存进这个动作」: what was changed is kept beside the motion's file; resolves to what to say */
    async save(): Promise<string> {
        const a = this.deps.cast.selected;
        if (!this.active(a) || !a.fileMotion!.ref) return "这个动作记不住调整（不是从动作库里打开的）";
        const fm = a.fileMotion!;
        const t = this.toSave(a);
        const r = await this.deps.api.saveTweak(fm.ref!, t);
        if ("error" in r) {
            return r.error === "outside"
                ? `「${fm.name}」不在工坊的动作库里，存不了调整：先把它放进「动作」文件夹`
                : `「${fm.name}」的文件找不到了，存不了调整`;
        }
        a.tweak.kept = r.saved ? JSON.stringify(t) : "";
        fm.tweak = r.saved ? t : null;
        this.deps.changed();
        if (!r.saved) return `「${fm.name}」没有调整了，之前存的已移到废纸篓`;
        const what: string[] = [];
        const n = Object.keys(t.morphs).length;
        if (n) what.push(`${n} 个表情`);
        if (t.place) what.push("站的位置和朝向");
        return `存进了「${fm.name}」：${what.join("和")}。以后打开它会自动带上（动作文件本身没改）`;
    }
}
