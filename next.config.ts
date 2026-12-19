import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The API routes load their immutable JSON snapshot through node:fs.
  // Explicit tracing keeps both files available in Vercel serverless bundles.
  outputFileTracingIncludes: {
    "/api/**/*": ["./backend/data/*.json"],
  },
};

export default nextConfig;
