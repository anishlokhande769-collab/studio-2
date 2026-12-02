import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const www = path.join(root, 'www');

fs.rmSync(www, { recursive: true, force: true });
fs.mkdirSync(www, { recursive: true });

for (const item of ['index.html', 'styles.css', 'src', 'vendor', 'assets']) {
  const srcPath = path.join(root, item);
  const dstPath = path.join(www, item);
  if (fs.existsSync(srcPath)) {
    fs.cpSync(srcPath, dstPath, { recursive: true });
  }
}

console.log('Built www/ bundle (with real assets/samples/) for Capacitor.');
