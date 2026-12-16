// Run with Node after editing audio.js. Keep each language HTML usable by itself.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const audio = fs.readFileSync(path.join(__dirname, 'audio.js'), 'utf8').replaceAll('\r\n', '\n');
const code = Buffer.from(audio).toString('base64');
const pages = fs.readdirSync(root).filter(dir => fs.existsSync(path.join(root, dir, 'index.html')));
for (const dir of pages) {
  const page = path.join(root, dir, 'index.html');
  const html = fs.readFileSync(page, 'utf8');
  let count = 0;
  const updated = html.replace(/<script src="data:text\/javascript;base64,([^"]+)"><\/script>/g, (tag, data) => {
    if (!Buffer.from(data, 'base64').toString().startsWith('// Photo Market audio:')) return tag;
    count++;
    return tag.replace(data, code);
  });
  if (count !== 1) throw Error('Expected one audio script in ' + page);
  if (updated !== html) {
    if (process.argv.includes('--check')) throw Error('Outdated embedded audio in ' + page);
    fs.writeFileSync(page, updated);
  }
}
