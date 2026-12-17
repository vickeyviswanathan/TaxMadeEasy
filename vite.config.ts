import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const SCHEMA_DIR = fileURLToPath(new URL('./gov_docs/schemas', import.meta.url));

/**
 * Serves the official CBDT JSON schemas in dev and emits them into dist on build,
 * so the app can run ajv-draft-04 validation before every ITR JSON download.
 * gov_docs/ itself stays read-only in the repo; only bytes are copied out.
 */
function govSchemasPlugin(): Plugin {
  return {
    name: 'gov-schemas-static',
    configureServer(server) {
      server.middlewares.use('/schemas', (req, res, next) => {
        let name = '';
        try {
          name = decodeURIComponent((req.url || '').split('?')[0].replace(/^\//, ''));
        } catch {
          return next();
        }
        if (!/^[\w.-]+\.json$/.test(name)) return next();
        const file = `${SCHEMA_DIR}/${name}`;
        if (!fs.existsSync(file)) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const name of fs.readdirSync(SCHEMA_DIR)) {
        if (!name.endsWith('.json')) continue;
        this.emitFile({
          type: 'asset',
          fileName: `schemas/${name}`,
          source: fs.readFileSync(SCHEMA_DIR + '/' + name),
        });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [govSchemasPlugin()],
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
});
