// Her face between sentences follows the mood she set for herself (shared/emotionFaces.ts restingFace): in her home and in
// the rendered rooms as on the desktop. A mood she clearly shows (strength 2 or more) stays on her face while she
// rests; when it changes and she is not talking, her face changes with it.
import type { CompanionApi } from "../../preload/index";
import type { Emotion } from "../../shared/chat";
import { restingFace } from "../../shared/emotionFaces";
import type { LifeStatus, MoodView } from "../../shared/life";

export interface MoodFace {
    /** Her face while resting now */
    resting(): Emotion;
}

export function followMood(api: CompanionApi, setFace: (e: Emotion) => void, talking: () => boolean): MoodFace {
    let mood: MoodView | null = null;
    const apply = (s: LifeStatus): void => {
        const before = restingFace(mood);
        mood = s.mood ?? null;
        const now = restingFace(mood);
        if (now !== before && !talking()) setFace(now);
    };
    void api.life.status().then(apply, () => undefined);
    api.life.onStatus(apply);
    return { resting: () => restingFace(mood) };
}
