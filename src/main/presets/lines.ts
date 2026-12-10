// Every pre-made line written so far, as the app ships them (more batches join this list). Only text and mouth
// shapes: the recordings live in userData/voice/presets and are never part of the repository.
import type { PresetLine } from "../../shared/presets";
import { catalog } from "./brain";
import step1 from "./lines-step1.json";

export const PRESET_LINES: PresetLine[] = [...catalog(step1)];
