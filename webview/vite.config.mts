import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite-plus";

/**
 * `vp build --watch` follows the module graph. SvelteKit rewrites
 * `.svelte-kit/generated` at the start of every production build, which
 * otherwise schedules another build immediately.
 * Only applies when watch mode is already enabled, so a normal `vp build`
 * and SvelteKit's nested client build still exit.
 */
function ignoreGeneratedWatchOutput() {
  return {
    name: "kulala-ignore-generated-watch",
    config(config: { build?: { watch?: { exclude?: unknown } | null } }) {
      const watch = config.build?.watch;
      if (!watch || typeof watch !== "object") return;
      const current = watch.exclude;
      const exclude = [
        ...(Array.isArray(current) ? current : current ? [current] : []),
        /[/\\]\.svelte-kit[/\\]/,
      ];
      return { build: { watch: { exclude } } };
    },
  };
}

export default defineConfig({
  plugins: [tailwindcss(), sveltekit(), ignoreGeneratedWatchOutput()],
  optimizeDeps: {
    include: ["monaco-editor"],
  },
  worker: {
    format: "es",
  },
  build: {
    // Monaco is large; keep chunks manageable for webview loading.
    chunkSizeWarningLimit: 3000,
  },
});
