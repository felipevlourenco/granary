import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: { unoptimized: true },
  experimental: { isrFlushToDisk: false },
};

export default createNextIntlPlugin()(nextConfig);
