import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // Leave headroom for the API's 120-second generation deadline.
  experimental: { proxyTimeout: 150_000 },
  async rewrites() {
    if (process.env.ELFI_AUTH_WEB !== "true") return [];
    const port = process.env.ELFI_AUTH_API_PORT ?? "4000";
    if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
      throw new Error("ELFI_AUTH_API_PORT must be a valid loopback port");
    return [
      {
        source: "/v1/:path*",
        destination: `http://127.0.0.1:${port}/v1/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/app/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      ...["/login", "/register", "/workspace-preview", "/v1/:path*"].map(
        (source) => ({
          source,
          headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
        }),
      ),
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' blob: data:",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default config;
