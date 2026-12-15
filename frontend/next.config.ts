import type { NextConfig } from "next";

// Static export settings for GitHub Pages. NEXT_PUBLIC_BASE_PATH is the
// repository path, e.g. "/invoice-desk" for https://<user>.github.io/invoice-desk/.
// For Vercel or local development leave it unset.
const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  trailingSlash: true,
  images: { unoptimized: true },
};

export default nextConfig;
