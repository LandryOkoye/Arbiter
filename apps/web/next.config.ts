import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@arbiter/ui", "@arbiter/types", "@arbiter/config"],
};

export default nextConfig;
