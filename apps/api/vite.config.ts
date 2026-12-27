import { defineConfig } from 'vite';

/** Bundles the service into one file. `sharp` has native parts, so the build script copies it. */
export default defineConfig({
  build: { ssr: 'src/server.ts', target: 'node24', outDir: '../../dist', emptyOutDir: false, rolldownOptions: { output: { entryFileNames: 'server.js' } } },
  ssr: { noExternal: true, external: ['sharp'] },
});
