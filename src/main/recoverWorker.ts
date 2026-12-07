// 找回镜头和音乐 runs here, off the main process: walking 下载 / 桌面 / 文稿 and reading .zip files can take a while,
// and the pet and every window would stop until it is done.
import { parentPort, workerData } from "node:worker_threads";

import { recoverCompanions } from "./workshopRecover.ts";

const job = workerData as { library: string; roots: string[]; only?: string };
try {
    parentPort?.postMessage({ ok: true, summary: recoverCompanions(job.library, job.roots, job.only) });
} catch (e) {
    parentPort?.postMessage({ ok: false, error: e instanceof Error ? e.message : String(e) });
}
