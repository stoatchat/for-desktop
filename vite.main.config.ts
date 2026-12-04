import { cpSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { type Plugin, defineConfig } from "vite";

// Copy the Windows badge overlays into the build output.
const copyBadges = (): Plugin => ({
  name: "stoat:copy-badges",
  apply: "build",
  closeBundle() {
    const root = this.environment.config.root;
    const src = path.join(root, "assets", "desktop", "badges");
    if (!existsSync(src)) {
      console.warn(
        `[stoat:copy-badges] ${src} not found (is the assets submodule checked out?) - skipping`,
      );
      return;
    }
    const dest = path.join(root, ".vite", "build", "badges");
    mkdirSync(dest, { recursive: true });
    for (const file of readdirSync(src)) {
      if (file.endsWith(".ico")) {
        cpSync(path.join(src, file), path.join(dest, file), {
          dereference: true,
        });
      }
    }
  },
});

// https://vitejs.dev/config
export default defineConfig({
  plugins: [copyBadges()],
  build: {
    rollupOptions: {
      external: ["node-pipewire", "uiohook-napi"],
    },
  },
});
