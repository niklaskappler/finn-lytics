import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // separate build dirs let a test build run next to the production server (NEXT_DIST_DIR=.next-test)
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
};

export default nextConfig;
