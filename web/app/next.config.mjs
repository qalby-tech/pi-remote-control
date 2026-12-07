/** Static export: the Node bridge (web/server.mjs) serves ./out and the /api routes. */
const nextConfig = { output: "export", images: { unoptimized: true }, reactStrictMode: true };
export default nextConfig;
