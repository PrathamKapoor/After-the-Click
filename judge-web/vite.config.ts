import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { buildSourceIdentity, writeFrontendManifest } from '../scripts/frontend-build-manifest.mjs';

const buildIdentity=buildSourceIdentity();
export default defineConfig({
  build:{target:'es2022'},
  server:{proxy:{'/api':'http://127.0.0.1:4174'}},
  plugins:[{
    name:'atc-build-inventory',
    apply:'build',
    closeBundle() { writeFrontendManifest(resolve('dist'),buildIdentity); }
  }]
});
