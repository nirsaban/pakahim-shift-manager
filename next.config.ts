import type { NextConfig } from "next";

// One id per build, inlined into BOTH the client bundle and the server. An
// installed PWA keeps its old page alive for days; comparing the id it was
// built with against what /api/version reports is how it learns a newer
// release is live (see app/_components/AppUpdate.tsx).
const APP_BUILD_ID = process.env.APP_BUILD_ID || new Date().toISOString();

const nextConfig: NextConfig = {
  output: "standalone",
  env: {
    NEXT_PUBLIC_APP_BUILD_ID: APP_BUILD_ID,
  },
  // Baileys is pure ESM and pulls in native/optional deps that the server
  // bundler mangles; leaving it external means Node loads it from node_modules
  // at runtime, which is also why lib/whatsapp/service.ts imports it lazily.
  serverExternalPackages: ["baileys", "pino"],
  outputFileTracingRoot: __dirname,
  turbopack: {
    root: __dirname,
  },
};

export default nextConfig;
