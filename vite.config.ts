import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset paths, so the build works under /tunefind/ on GitHub Pages.
  base: "./",
  server: {
    port: 5173,
    strictPort: true,
    // Allow requests through the cloudflared quick tunnel.
    allowedHosts: [".trycloudflare.com"],
  },
});
