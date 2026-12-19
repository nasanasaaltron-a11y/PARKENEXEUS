import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // The API routes load their immutable JSON snapshot through node:fs.
  // Explicit tracing keeps both files available in Vercel serverless bundles.
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
  outputFileTracingIncludes: {
    "/api/**/*": ["./backend/data/*.json"],
  },
};

export default nextConfig;
