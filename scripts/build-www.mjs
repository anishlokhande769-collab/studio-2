import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const www = path.join(root, 'www');

// Ensure offline 48 kHz Tanpura & Tabla WAV samples are generated first
execFileSync(process.execPath, [path.join(root, 'scripts', 'generate-samples.mjs')], {
  stdio: 'inherit',
});

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });

for (const item of ['index.html', 'styles.css', 'src', 'vendor', 'assets']) {
  const srcPath = path.join(root, item);
  const dstPath = path.join(www, item);
  if (fs.existsSync(srcPath)) {
    fs.cpSync(srcPath, dstPath, { recursive: true });
  }
}

console.log('Built www/ bundle (including assets/samples/) for Capacitor.');
