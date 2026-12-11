// 组合: the whole stage kept as one file of the library, and put back with one click. Saving writes who stands where
// (model, spot, gaze, hidden), each person's pose and keyframes as MMD files of their own, which dance plays on whom
// (with its face files) and the dance's camera and music, with their switches and the music's offset. Opening one
// first keeps what is on the stage now as the combo 「换组合之前」, so one click goes back.
import type { MmdAnimation } from "babylon-mmd/esm/Loader/Animation/mmdAnimation";

import type { CompanionApi } from "../../../preload/index";
import { BEFORE_COMBO, type ComboFile, type ComboLink, type ComboOwnFile, type ComboPerson } from "../../../shared/combo";
import { clonePose, emptyPose } from "../../../shared/pose";
import { type CastMember, newCastMember, safeFileName, type WorkshopState } from "../../../shared/workshop";
import { type Actor, type Cast, motionKey } from "./cast";
import type { PoseEditor } from "./editor";
import { faceOnly, motionContent, motionFile, poseFile, readMotion, readPose, sidecarTimeline, withFaces } from "./files";
import { nameList } from "./library";
import type { MediaOwner, StageMedia } from "./media";
import type { WorkshopScene } from "./scene";
import type { SetPieces } from "./sets";
import type { TimelineUi } from "./timelineUi";
import { newTweak, type Tweaks } from "./tweak";
import { toast } from "./ui";

type WorkshopApi = CompanionApi["workshop"];

export interface ComboDeps {
    api: WorkshopApi;
    scene: WorkshopScene;
    cast: Cast;
    editor: PoseEditor;
    timeline: TimelineUi;
    media: StageMedia;
    /** Everyone in view (after a combo is put on the stage, unless the dance's camera is followed) */
    frameAll: () => void;
    /** Opening a combo made a model readable again (one that was opened only in the workshop) */
    modelsChanged: (models: WorkshopState["models"]) => void;
    thumbnail: () => Promise<Uint8Array | undefined>;
    showTimeline: () => void;
    tweaks: Tweaks;
    /** Stages and props on the stage (场景道具) */
    sets: SetPieces;
}

export interface ComboDraft {
    combo: ComboFile;
    own: ComboOwnFile[];
    /** Names MMD's files cannot hold (kept in the .json beside them) */
    skipped: string[];
    /** Motions playing whose file is not known (opened before this version): left out */
    lost: string[];
}

export class Combos {
    constructor(private deps: ComboDeps) {}

    /** What is on the stage now, as a combo: the files it points at by the main process's refs, each one's own files */
    draft(): ComboDraft | null {
        const { cast, editor, media } = this.deps;
        const actors = cast.actors;
        if (!actors.length) return null;
        const own: ComboOwnFile[] = [];
        const skipped = new Set<string>();
        const lost: string[] = [];
        const taken = new Set<string>();
        const fileName = (base: string, ext: string): string => {
            const safe = safeFileName(base);
            let name = safe + ext;
            for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${safe} ${i}${ext}`;
            taken.add(name.toLowerCase());
            return name;
        };
        const people: ComboPerson[] = actors.map((a, i) => {
            const who = `${i + 1} ${cast.nameOf(a)}`;
            const modelName = a.rig?.loaded.info.name ?? "";
            const pose = a === cast.selected ? clonePose(editor.pose) : clonePose(a.member.pose ?? emptyPose());
            const pf = poseFile(pose, modelName);
            pf.skipped.forEach((n) => skipped.add(n));
            const poseName = fileName(`${who} 姿势`, ".vpd");
            own.push({ name: poseName, data: pf.data, sidecar: pf.sidecar });
            let keys: string | null = null;
            if (a.member.timeline.keys.length) {
                const mf = motionFile(a.member.timeline, modelName);
                mf.skipped.forEach((n) => skipped.add(n));
                keys = fileName(`${who} 关键帧`, ".vmd");
                own.push({ name: keys, data: mf.data, sidecar: mf.sidecar });
            }
            const fm = a.fileMotion;
            let dance: ComboLink | null = null;
            const faces: ComboLink[] = [];
            if (fm?.ref) {
                dance = { name: fm.name, at: { ref: fm.ref } };
                for (const [k, ref] of (fm.faceRefs ?? []).entries()) faces.push({ name: fm.faces?.[k] ?? "表情", at: { ref } });
            } else if (fm) lost.push(fm.name);
            return {
                model: a.member.path,
                place: { ...a.member.place },
                hidden: a.member.hidden,
                gaze: a.member.gaze,
                pose: poseName,
                keys,
                motionName: a.member.motionName,
                dance,
                faces,
                // her spot is kept above already: only the face changed on top of her dance
                ...(dance && Object.keys(a.tweak.morphs).length ? { tweak: { morphs: { ...a.tweak.morphs } } } : {})
            };
        });
        const cam = media.camera;
        const sets = this.deps.sets.draft().map((x) => ({ member: x.member, motion: x.motion ? { name: x.motion.name, at: { ref: x.motion.ref } } : null }));
        const combo: ComboFile = {
            app: "phrolova-workshop",
            version: 1,
            kind: "combo",
            people,
            selected: Math.max(0, cast.selected ? actors.indexOf(cast.selected) : 0),
            stage: {
                camera: cam ? (cam.ref ? { name: cam.name, at: { ref: cam.ref } } : { name: cam.name, own: true }) : null,
                follow: media.follow,
                music: media.music ? { name: media.music.name, at: { ref: media.music.ref } } : null,
                musicOn: media.musicOn,
                offset: media.offset
            },
            ...(sets.length ? { sets } : {})
        };
        return { combo, own, skipped: [...skipped], lost };
    }

    /** 存组合 */
    /**
     * The stage as it is now is what is saved: the picture (slow to take with a big stage, or with software drawing) is
     * taken after, so nothing changed in the meantime gets in.
     */
    async save(typed: string, overwrite: boolean, picture?: () => Promise<Uint8Array | undefined>): Promise<{ name: string; note: string } | { error: string }> {
        const d = this.draft();
        if (!d) return { error: "台上还没有人" };
        const thumb = picture ? await picture() : undefined;
        const r = await this.deps.api.saveCombo(typed, d.combo, d.own, { ...(thumb ? { thumb } : {}), overwrite });
        if ("error" in r) return r;
        const notes: string[] = [];
        if (d.lost.length) notes.push(`「${nameList(d.lost)}」是这次更新前打开的，没记住文件在哪，重新打开一次再存就会记住`);
        if (d.skipped.length) notes.push(`${nameList(d.skipped)} 的名字 MMD 文件存不下，记在旁边的 .json 里`);
        return { name: r.name, note: notes.length ? `（${notes.join("；")}）` : "" };
    }

    /** Put a combo of the library on the stage (`file` as listed) */
    async open(file: string, name: string): Promise<boolean> {
        const { api, cast, timeline, media, scene } = this.deps;
        const r = await api.readCombo(file);
        if (!r) {
            toast(`组合「${name}」打不开（文件可能被移走或改坏了）`, 4200);
            return false;
        }
        if (!r.combo.people.length) {
            toast(`组合「${name}」里的模型都找不到了：${nameList(r.missing)}`, 6000);
            return false;
        }
        if (r.models) this.deps.modelsChanged(r.models);
        // what is on the stage now is kept, so one click goes back
        let kept = false;
        if (r.name !== BEFORE_COMBO && cast.actors.some((a) => a.rig)) {
            const d = this.draft();
            const thumb = await this.deps.thumbnail();
            if (d) kept = "name" in (await api.saveCombo(BEFORE_COMBO, d.combo, d.own, { ...(thumb ? { thumb } : {}), overwrite: true }));
        }
        timeline.pause();
        media.clearCamera();
        media.clearMusic();

        const members: CastMember[] = r.combo.people.map((p, i) => {
            const m = newCastMember(p.model, p.place);
            m.hidden = p.hidden;
            m.gaze = p.gaze;
            m.motionName = p.motionName;
            const own = r.files[i];
            if (own?.pose) m.pose = readPose(own.pose.data, own.pose.sidecar);
            const keys = own?.keys ? sidecarTimeline(own.keys.sidecar) : null;
            if (keys) m.timeline = keys;
            return m;
        });
        await cast.replaceAll(members, r.combo.selected);

        const missing = [...r.missing];
        const read = async (link: ComboLink): Promise<MmdAnimation | null> => {
            const data = "ref" in link.at ? await api.companion(link.at.ref) : null;
            if (!data) return null;
            try {
                return await readMotion(scene.scene, link.name, data);
            } catch {
                return null;
            }
        };
        // each one's dance, with her face files on top
        const dances: { a: Actor; body: MmdAnimation }[] = [];
        for (const [i, p] of r.combo.people.entries()) {
            const a = cast.actors.find((x) => x.member === members[i]);
            if (!a) {
                missing.push(`模型「${p.model.split(/[\\/]/).pop()}」`);
                continue;
            }
            if (!a.rig || !p.dance || !("ref" in p.dance.at)) continue;
            const body = await read(p.dance);
            if (!body || motionContent(body) !== "motion") {
                missing.push(`「${p.dance.name}」`);
                continue;
            }
            dances.push({ a, body });
            const faces: { name: string; ref: string; animation: MmdAnimation }[] = [];
            for (const f of p.faces) {
                const anim = await read(f);
                if (anim && faceOnly(anim) && "ref" in f.at) faces.push({ name: f.name, ref: f.at.ref, animation: anim });
            }
            const played = faces.length ? withFaces(p.dance.name, body, faces.map((f) => f.animation)) : body;
            await timeline.openFileMotion(
                { name: p.dance.name, animation: played, faces: faces.map((f) => f.name), ref: p.dance.at.ref, faceRefs: faces.map((f) => f.ref) },
                a,
                false
            );
            if (p.tweak) this.deps.tweaks.restore(a, { ...newTweak(), morphs: { ...p.tweak.morphs } });
        }

        // the dance's camera and music, as they were: they go with the first one's dance (as 「一键分给大家」 gives them)
        const st = r.combo.stage;
        const first = cast.actors.find((a) => a.fileMotion);
        const owner: MediaOwner | null = first?.fileMotion ? { actor: first.id, motion: motionKey(first.fileMotion) } : null;
        if (st.camera && "at" in st.camera && "ref" in st.camera.at) {
            const anim = await read(st.camera);
            if (anim && motionContent(anim) === "camera") media.setCamera(st.camera.name, anim, st.camera.at.ref, owner);
            else missing.push(`镜头「${st.camera.name}」`);
        } else if (st.camera && "own" in st.camera) {
            const withCamera = dances.find((d) => d.body.cameraTrack.frameNumbers.length > 0);
            const fm = withCamera?.a.fileMotion;
            if (withCamera && fm) media.setCamera(st.camera.name, withCamera.body, null, { actor: withCamera.a.id, motion: motionKey(fm) });
        }
        if (media.camera) media.setFollow(st.follow);
        if (st.music && "ref" in st.music.at) {
            const data = await api.companion(st.music.at.ref);
            if (data && (await media.setMusic(st.music.name, st.music.at.ref, data, st.music.ext ?? "", owner))) {
                media.setOffset(st.offset);
                media.setMusicOn(st.musicOn);
            } else missing.push(`音乐「${st.music.name}」`);
        }

        // the stages and props, as they were (the motions they played go with the first one's dance too)
        const sets: Parameters<SetPieces["replaceAll"]>[0] = [];
        for (const x of r.combo.sets ?? []) {
            let motion: { name: string; animation: MmdAnimation; ref: string | null } | null = null;
            if (x.motion && "ref" in x.motion.at) {
                const anim = await read(x.motion);
                if (anim) motion = { name: x.motion.name, animation: anim, ref: x.motion.at.ref };
                else missing.push(`「${x.motion.name}」`);
            }
            sets.push({ member: x.member, motion });
        }
        missing.push(...(await this.deps.sets.replaceAll(sets, owner)));

        const moving = cast.actors.some((a) => a.fileMotion || a.member.timeline.keys.length >= 2) || this.deps.sets.lengths().length > 0;
        if (moving) {
            this.deps.showTimeline();
            await timeline.restart();
        } else timeline.seek(0);
        if (!media.following) this.deps.frameAll();

        const people = cast.actors.map((a) => cast.nameOf(a)).join("、");
        const back = kept ? `；刚才台上的样子存成了组合「${BEFORE_COMBO}」，点它就能回去` : "";
        const lack = missing.length ? `；找不到 ${nameList(missing)}，没放` : "";
        toast(`换上了组合「${r.name}」：${people}${back}${lack}`, missing.length || kept ? 7000 : 4200);
        return true;
    }
}
