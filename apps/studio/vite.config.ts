import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { playerProxy, ports, serverOptions } from '../../vite.shared.ts';

// The Player is also reachable at /player/ here, so one address is enough for both.
const server = serverOptions(ports.studio, playerProxy);

export default defineConfig({
  plugins: [react()],
  server,
  preview: server,
  // Slide assets own /assets, so Studio's own files go elsewhere.
  build: { assetsDir: 'static' },
});
