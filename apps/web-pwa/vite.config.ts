import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');
const MODELS_DIR = path.join(ROOT, 'models');
const WASM_DIR = path.join(ROOT, 'packages', 'core-asr', 'wasm');

function tinyasrAssetsPlugin(): Plugin {
  return {
    name: 'tinyasr-static-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');

        const url = (req.url || '').split('?')[0];
        if (url.startsWith('/models/')) {
          const filename = path.basename(url);
          const full = path.join(MODELS_DIR, filename);
          if (fs.existsSync(full)) {
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Content-Length', String(fs.statSync(full).size));
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
        if (url.startsWith('/wasm/')) {
          const filename = path.basename(url);
          const full = path.join(WASM_DIR, filename);
          if (fs.existsSync(full)) {
            res.setHeader('Content-Type', 'application/wasm');
            res.setHeader('Content-Length', String(fs.statSync(full).size));
            res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
        next();
      });
    },
    closeBundle() {
      // Copy WASM binaries and models into dist/ so PWA / Capacitor / Preview work self-contained
      const distDir = path.resolve(__dirname, 'dist');
      const distWasm = path.join(distDir, 'wasm');
      const distModels = path.join(distDir, 'models');
      fs.mkdirSync(distWasm, { recursive: true });
      fs.mkdirSync(distModels, { recursive: true });

      if (fs.existsSync(WASM_DIR)) {
        for (const f of fs.readdirSync(WASM_DIR)) {
          if (f.endsWith('.wasm')) {
            fs.copyFileSync(path.join(WASM_DIR, f), path.join(distWasm, f));
          }
        }
      }
      if (fs.existsSync(MODELS_DIR)) {
        for (const f of fs.readdirSync(MODELS_DIR)) {
          if (f.endsWith('.gz')) {
            fs.copyFileSync(path.join(MODELS_DIR, f), path.join(distModels, f));
          }
        }
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), tinyasrAssetsPlugin()],
  server: {
    port: 5173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    port: 4173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
