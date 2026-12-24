import type { NextConfig } from "next";

const api = process.env.GOLDSEAM_API;
const config: NextConfig = {
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Live runs exist only when the Python server is running; the public site plays recordings.
  rewrites: async () => (api ? [{ source: "/api/:path*", destination: `${api}/api/:path*` }] : []),
};
export default config;
