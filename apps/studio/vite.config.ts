import { randomUUID } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { playerProxy, ports, serverOptions } from '../../vite.shared.ts';

// The Player is also reachable at /player/ here, so one address is enough for both.
const server = serverOptions(ports.studio, playerProxy);

/**
 * The editor canvas shares Studio's origin, so a script hidden in imported slides could act as the
 * operator. This policy, which the canvas inherits, blocks all inline scripts and outside servers.
 */
function contentSecurityPolicy(nonce?: string): Plugin {
  const content = [
    "default-src 'self'",
    `script-src 'self'${nonce ? ` 'nonce-${nonce}'` : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'billboard:csp',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig(({ command, isPreview }) => {
  // Vite's development server needs one inline script; a fresh nonce allows only that.
  const nonce = command === 'serve' && !isPreview ? randomUUID() : undefined;
  return {
    plugins: [react(), contentSecurityPolicy(nonce)],
    html: nonce ? { cspNonce: nonce } : {},
    server,
    preview: server,
    // Slide assets own /assets, so Studio's own files go elsewhere.
    build: { assetsDir: 'static' },
  };
});
