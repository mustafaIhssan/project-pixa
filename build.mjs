import { build } from 'vite';
import ts from 'typescript';
import fs from 'node:fs';
const config = {
  configFile: false,
  esbuild: false,
  resolve: { preserveSymlinks: true },
  plugins: [
    {
      name: 'pixa-typescript',
      enforce: 'pre',
      transform(code, id) {
        if (id.includes('node_modules'))
          return code.replaceAll('process.env.NODE_ENV', JSON.stringify('production'));
        if (/\.tsx?$/.test(id))
          return ts.transpileModule(code, {
            fileName: id,
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
              jsx: ts.JsxEmit.ReactJSX,
            },
          }).outputText;
      },
    },
  ],
  build: { minify: false, cssMinify: false, target: 'esnext' },
};
await build(config);
await build({
  ...config,
  build: {
    ...config.build,
    emptyOutDir: false,
    rollupOptions: { input: 'src/worker.ts', output: { entryFileNames: 'assets/worker.js' } },
  },
});
const files = [
  '/',
  '/icon.svg',
  '/app.webmanifest',
  ...fs.readdirSync('dist/assets').map((x) => '/assets/' + x),
];
fs.writeFileSync(
  'dist/sw.js',
  `const cache='pixa-${Date.now()}'
self.oninstall=e=>e.waitUntil(caches.open(cache).then(c=>c.addAll(${JSON.stringify(files)})).then(()=>self.skipWaiting()))
self.onactivate=e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('pixa-')&&k!==cache).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))
self.onfetch=e=>{let u=new URL(e.request.url);if(u.origin===location.origin&&!u.pathname.startsWith('/api/')&&e.request.method==='GET')e.respondWith(e.request.mode==='navigate'?fetch(e.request).catch(()=>caches.match('/')):caches.match(e.request).then(r=>r||fetch(e.request)))}
`,
);
