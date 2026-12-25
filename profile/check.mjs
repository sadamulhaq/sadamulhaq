// Draws the cards, then checks the maths, every SVG and the README. Stops with an error if anything is wrong.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { blocks, share, streaks } from './render.mjs'; // importing it draws the cards

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

// [longest, current] streak for a list of daily counts.
const run = counts => {
  const { longest, current } = streaks(counts.map((count, i) => ({ date: i, count })));
  return [longest.length, current.length];
};
assert.deepEqual(run([1, 1, 0, 1, 1, 1]), [3, 3]);
assert.deepEqual(run([1, 1, 1, 0, 1, 0]), [3, 1], 'an empty today must not end the streak yet');
assert.deepEqual(run([1, 1, 0, 0]), [2, 0], 'an empty yesterday must end it');
assert.deepEqual(run([0, 0, 0]), [0, 0]);

assert.deepEqual([0, 1, 1187].map(n => blocks(n, 1187, 24)), [0, 1, 24]);
assert.ok(blocks(7, 1187, 24) > blocks(1, 1187, 24), 'small numbers must still differ');

for (const sizes of [[1], [1, 1, 1], [997, 2, 1], [43, 19, 13, 10, 8, 4, 3]]) {
  assert.equal(share(sizes).reduce((a, b) => a + b), 100);
}

const files = await readdir(new URL('cards/', import.meta.url));
for (const file of files) {
  const svg = await read(`cards/${file}`);
  await sharp(Buffer.from(svg)).stats().catch(error => assert.fail(`${file} is not a valid SVG: ${error.message}`));
  const code = svg.replace(/base64,[\w+/=]+/g, '');
  const rule = (ok, problem) => assert.ok(ok, `${file}: ${problem}`);
  rule(!/<script|<foreignObject|<image|\son\w+=|javascript:/i.test(code), 'has a script or something GitHub blocks');
  rule(!/(href|src)\s*=|@import|url\((?!data:|#)/i.test(code), 'loads an outside file');
  rule(!/NaN|undefined|Infinity|\[object/.test(code), 'has a broken value');
  rule(code.includes('prefers-reduced-motion:reduce'), 'ignores reduced motion');
  const seconds = +code.match(/animation-duration:([\d.]+)s/)[1];
  rule(seconds >= 10 && seconds <= 14, `loops every ${seconds} seconds`);
  for (const [, name] of code.matchAll(/animation-name:(\w+)/g)) rule(code.includes(`@keyframes ${name}{`), `has no keyframes called ${name}`);
}

const readme = await read('../README.md');
const used = [...readme.matchAll(/profile\/cards\/([\w-]+\.svg)/g)].map(m => m[1]);
assert.deepEqual([...used].sort(), [...files].sort(), 'README.md and profile/cards/ do not match');
for (const [img] of readme.matchAll(/<img[^>]*>/g)) assert.match(img, /alt="[^"]+"/, 'an image has no alt text');
assert.doesNotMatch(readme, /max-width[^"]*prefers-color-scheme: /, 'GitHub would show phone cards on computers, see picture() in render.mjs');

console.log(`All good: ${files.length} valid SVGs, and README.md uses every one.`);
