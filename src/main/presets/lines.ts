// Every pre-made line written so far, as the app ships them (more batches join this list). Only text and mouth
// shapes: the recordings live in userData/voice/presets and are never part of the repository.
import { type PresetLine, shippedLines } from "../../shared/presets";
import { catalog } from "./brain";
import step1 from "./lines-step1.json";
import step2 from "./lines-step2.json";
import sunset from "./lines-sunset.json";

export const PRESET_LINES: PresetLine[] = shippedLines([catalog(step1), catalog(step2), catalog(sunset)]);
