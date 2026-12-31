import { defineConfig } from 'vite';
import { devServer, playerProxy, ports, serverOptions } from '../../vite.shared.ts';

const server = serverOptions(ports.player, playerProxy);

export default defineConfig({ base: '/player/', server: { ...server, ...devServer }, preview: server, build: { assetsDir: 'static' } });
