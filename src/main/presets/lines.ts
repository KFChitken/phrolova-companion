// Every pre-made line written so far, as the app ships them (more batches join this list). Only text and mouth
// shapes: the recordings live in userData/voice/presets (presets-en for the English lines) and are never part of the
// repository. The English lines (lang "en", ids "en.…") are the Chinese ones translated, for 「她说的语言」 English.
import { type PresetLine, shippedLines } from "../../shared/presets";
import { catalog } from "./brain";
import step1 from "./lines-step1.json";
import step1en from "./lines-step1-en.json";
import step2 from "./lines-step2.json";
import step2en from "./lines-step2-en.json";
import sunset from "./lines-sunset.json";
import sunsetEn from "./lines-sunset-en.json";
// carried in through one of her doors from the desktop, one set per kind of room
import carried from "./lines-carried.json";
import carriedEn from "./lines-carried-en.json";
// her choosing where she is at home: off to another room by herself, yes or no when you invite her somewhere
import whereabouts from "./lines-whereabouts.json";
import whereaboutsEn from "./lines-whereabouts-en.json";
// sitting on the top edge of another app's window: sat down, sits some other way, the window flung or carried, put back
import perch from "./lines-perch.json";
import perchEn from "./lines-perch-en.json";
// on her lycoris wand: she calls it up, sits on it, sits her happy way, flung or carried on it, sends it away, comes down
import wand from "./lines-wand.json";
import wandEn from "./lines-wand-en.json";

export const PRESET_LINES: PresetLine[] = shippedLines([
    catalog(step1),
    catalog(step2),
    catalog(sunset),
    catalog(carried),
    catalog(whereabouts),
    catalog(perch),
    catalog(wand),
    catalog(step1en),
    catalog(step2en),
    catalog(sunsetEn),
    catalog(carriedEn),
    catalog(whereaboutsEn),
    catalog(perchEn),
    catalog(wandEn)
]);
