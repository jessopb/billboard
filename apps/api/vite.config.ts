import { defineConfig } from 'vite';

/** Bundles the local and the central service. `sharp` has native parts, so the build script copies it. */
export default defineConfig({
  build: {
    ssr: true,
    target: 'node24',
    outDir: '../../dist',
    emptyOutDir: false,
    rolldownOptions: { input: { server: 'src/server.ts', central: 'src/central.ts' }, output: { entryFileNames: '[name].js', chunkFileNames: 'shared/[name]-[hash].js' } },
  },
  ssr: { noExternal: true, external: ['sharp'] },
});
