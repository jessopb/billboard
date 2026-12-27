import { defineConfig } from 'vite';
import { ports, serverOptions } from '../../vite.shared.ts';

const server = serverOptions(ports.player);

export default defineConfig({ base: '/player/', server, preview: server, build: { assetsDir: 'static' } });
