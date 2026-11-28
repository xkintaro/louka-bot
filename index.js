// Entry point for `npm start` and for hosts that run `node index.js` directly.
// Rebuilds dist/ from src/ when it is missing or older, with a type-check-free transpile that needs little memory
// (type checking is `npm run check`), loads .env when present, then starts the bot.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, 'src'), dist = join(root, 'dist');
const sources = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? sources(join(dir, entry.name)) : entry.name.endsWith('.ts') ? [join(dir, entry.name)] : []);
const output = (file) => join(dist, relative(src, file)).replace(/\.ts$/u, '.js');

const files = sources(src);
if (files.some(file => !existsSync(output(file)) || statSync(output(file)).mtimeMs < statSync(file).mtimeMs)) {
  const ts = (await import('typescript')).default;
  const config = ts.readConfigFile(join(root, 'tsconfig.build.json'), ts.sys.readFile).config;
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  for (const file of files) {
    // A single-file transpile cannot see "type": "module", so the ES module output is stated explicitly.
    const compilerOptions = { ...options, module: ts.ModuleKind.ESNext, sourceMap: false };
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions, fileName: file });
    mkdirSync(dirname(output(file)), { recursive: true });
    writeFileSync(output(file), outputText);
  }
}

// Values already set by the host take precedence over the file.
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
await import('./dist/index.js');
