import { defineConfig } from "vitest/config";

// Unit tests that need Vite's module resolution: the chat core and memory (no Electron, no network, no API key), the phone service,
// and the workshop's file formats and pose maths. babylon-mmd uses extensionless imports, so Vite has to process it
// instead of handing it to Node as-is.
export default defineConfig({
    test: {
        include: ["tests/chat/**/*.test.ts", "tests/workshop/**/*.test.ts", "tests/phone/**/*.test.ts"],
        environment: "node",
        server: { deps: { inline: [/babylon-mmd/, /@babylonjs/] } }
    }
});
