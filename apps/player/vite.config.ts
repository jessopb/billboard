import { defineConfig } from 'vite';
import { playerProxy, ports, serverOptions } from '../../vite.shared.ts';

const server = serverOptions(ports.player, playerProxy);

export default defineConfig({ base: '/player/', server, preview: server, build: { assetsDir: 'static' } });
