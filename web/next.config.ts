import type { NextConfig } from "next";
// import createMDX from '@next/mdx';
import createNextIntlPlugin from 'next-intl/plugin';
const withNextIntl = createNextIntlPlugin();
const nextConfig: NextConfig = {
  // pageExtensions: ['js', 'jsx', 'md', 'mdx', 'ts', 'tsx'],
  // output: 'export',
  basePath: '/meta-live2d',
  output: 'standalone',
  distDir: './dist',
  // 防止dev模式下模拟立即卸载组件和重新挂载组件的行为
  reactStrictMode: false,
  async rewrites() {
    const backend = process.env.SENTIO_WIDGET_BACKEND_URL || 'http://127.0.0.1:8880';
    return [{
      source: '/adh/widget/v0/:appId/:operation(config|session|chat|asr|tts)',
      destination: new URL('/adh/widget/v0/:appId/:operation', backend).href,
    }];
  },
};

// const withMDX = createMDX({
//   // Add markdown plugins here, as desired
// })

// export default withMDX(withNextIntl(nextConfig));
export default withNextIntl(nextConfig);
