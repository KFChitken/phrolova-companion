import { defineConfig } from "vitest/config";

// Unit tests for the chat core and memory (no Electron, no network, no API key)
export default defineConfig({
    test: {
        include: ["tests/chat/**/*.test.ts"],
        environment: "node"
    }
});
