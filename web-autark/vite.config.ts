import { defineConfig } from 'vite';

export default defineConfig({
  server: { fs: { allow: ['..'] } },
  // autk-db (used only by data-db.ts) must stay out of Vite's dependency pre-bundling: it loads its
  // DuckDB worker and wasm files as `?url` assets, and pre-bundling breaks those paths ("error in
  // duckdb worker"). Its own dependencies still need pre-bundling, because some are CommonJS, which a
  // browser cannot import as served.
  optimizeDeps: { exclude: ['@urban-toolkit/autk-db'], include: ['@urban-toolkit/autk-db > @turf/turf', '@urban-toolkit/autk-db > geotiff > lerc'] },
});
