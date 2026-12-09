// Bundles blind-test.ts (and the app's memory and prompt code it reuses) into one file that plain Node runs.
//   node tools/blind-test/build.mjs
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
await build({
    entryPoints: [join(here, "blind-test.ts")],
    outfile: join(here, "blind-test.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    plugins: [
        {
            // "file.md?raw" (as vite reads it in the app) is the file's text
            name: "raw",
            setup(b) {
                b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: resolve(args.resolveDir, args.path.slice(0, -4)), namespace: "raw" }));
                b.onLoad({ filter: /.*/, namespace: "raw" }, async (args) => ({ contents: await readFile(args.path, "utf8"), loader: "text" }));
            }
        }
    ],
    external: ["electron"],
    banner: { js: "// Built by tools/blind-test/build.mjs from blind-test.ts: edit that, not this.\nimport { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    minify: true,
    legalComments: "none",
    logLevel: "warning"
});
console.log("wrote tools/blind-test/blind-test.mjs");
