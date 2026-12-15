import { bindings, defineConfig, defineWorker, triggers } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "ai-model-video-studio",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-15",
    compatibilityFlags: ["nodejs_compat"],
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    triggers: [triggers.scheduled({ schedule: "*/1 * * * *" })],
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({ name: "ai-model-video-studio-db" }),
      STORAGE_BUCKET: bindings.r2({ name: "ai-model-video-studio-media" }),
    },
  }),
});
