import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The API route handlers import the JSON-backed store from backend/.
  // Include both snapshots in each relevant serverless function bundle.
  outputFileTracingIncludes: {
    "/api/*": ["./backend/data/*.json"],
  },
};

export default nextConfig;
