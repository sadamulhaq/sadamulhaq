// Draws every card for computers and for phones, in light and dark, into profile/cards/, then writes README.md.
// Words and colours come from config.json. Numbers come from data/github.json (see fetch.mjs).
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const at = path => new URL(path, import.meta.url);
const config = JSON.parse(await readFile(at('config.json'), 'utf8'));

// ---------------------------------------------------------------- small helpers

const num = v => +v.toFixed(2);
const sum = list => list.reduce((a, b) => a + b, 0);
const count = n => n.toLocaleString('en-US');
const plural = (n, word) => `${count(n)} ${word}${n === 1 ? '' : 's'}`;
const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt()};`);
const sha1 = s => createHash('sha1').update(s).digest('hex');
// Breaks words into lines of at most `most` letters.
function wrap(words, most) {
  const lines = [''];
  for (const word of words.split(' ')) {
    if (lines.at(-1) && `${lines.at(-1)} ${word}`.length > most) lines.push(word);
    else lines[lines.length - 1] += (lines.at(-1) && ' ') + word;
  }
  return lines;
}

// The same "random" numbers on every run, so a render only changes when the content does.
function random(seed) {
  let a = parseInt(sha1(seed).slice(0, 8), 16);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
// 0 is the faintest filled square, 1 the fullest.
function shade(theme, t) {
  const i = Math.min(2, Math.floor(t * 3));
  return mix(theme.squares[i + 1], theme.squares[i + 2], t * 3 - i);
}
function contrast(a, b) {
  const [x, y] = [a, b].map(hex => {
    const [r, g, bl] = rgb(hex).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl + 0.05;
  });
  return Math.max(x, y) / Math.min(x, y);
}

// ---------------------------------------------------------------- the numbers

export function streaks(days) {
  const runs = [[]];
  for (const day of days) day.count ? runs.at(-1).push(day) : runs.push([]);
  return {
    longest: runs.reduce((a, b) => (b.length >= a.length ? b : a)),
    // A day without commits only breaks the streak once that day is over.
    current: runs.at(days.at(-1).count ? -1 : -2),
  };
}

// How many blocks a tower gets, on a log scale so 1 still shows next to 1,000.
export const blocks = (value, biggest, most) =>
  value ? Math.max(1, Math.round(1 + ((most - 1) * Math.log(value)) / Math.log(Math.max(biggest, 100)))) : 0;

// Whole percentages that always add up to 100.
export function share(sizes) {
  const exact = sizes.map(s => (100 * s) / sum(sizes));
  const whole = exact.map(Math.floor);
  const byRemainder = exact.map((e, i) => i).sort((a, b) => exact[b] - whole[b] - (exact[a] - whole[a]));
  for (const i of byRemainder.slice(0, 100 - sum(whole))) whole[i]++;
  return whole;
}

function sample() {
  const next = random('sample');
  const days = Array.from({ length: 371 }, (_, i) => {
    const level = next() < 0.3 ? 0 : 1 + Math.floor(next() * 4);
    return { date: new Date(Date.UTC(2025, 0, 5 + i)).toISOString().slice(0, 10), count: level * 2, level };
  });
  return {
    sample: true, commits: 640, prs: 48, issues: 17, stars: 96, repos: 12, days, contributions: sum(days.map(d => d.count)),
    languages: [['Python', 46], ['TypeScript', 24], ['Go', 17], ['CSS', 8], ['Shell', 5]].map(([name, size]) => ({ name, size })),
  };
}

const data = await readFile(at('data/github.json'), 'utf8').then(JSON.parse, () => sample());
const SAMPLE_LABEL = data.sample ? 'Sample data' : '';

// ---------------------------------------------------------------- drawing

// 5x7 pixel letters: seven rows each, one base-32 digit per row of five squares.
const FONT = {
  A: 'ehhvhhh', B: 'uhhuhhu', C: 'ehggghe', D: 'sihhhis', E: 'vgguggv', F: 'vgguggg', G: 'ehgnhhf', H: 'hhhvhhh', I: 'e44444e',
  J: '72222ic', K: 'hikokih', L: 'ggggggv', M: 'hrllhhh', N: 'hpljhhh', O: 'ehhhhhe', P: 'uhhuggg', Q: 'ehhhlid', R: 'uhhukih',
  S: 'fgge11u', T: 'v444444', U: 'hhhhhhe', V: 'hhhhha4', W: 'hhhllla', X: 'hha4ahh', Y: 'hhha444', Z: 'v1248gv',
  0: 'ehjlphe', 1: '4c4444e', 2: 'eh1248v', 3: 'v2421he', 4: '26aiv22', 5: 'vgu11he', 6: '68guhhe', 7: 'v124888', 8: 'ehhehhe', 9: 'ehhf12c',
  '-': '000e000', '.': '0000044',
};
// [column, row] of every lit square.
const pixels = letter => [...(FONT[letter.toUpperCase()] ?? '')].flatMap((digit, row) =>
  [0, 1, 2, 3, 4].filter(col => (parseInt(digit, 32) >> (4 - col)) & 1).map(col => [col, row]));

// Line icons (24x24) for names that simple-icons does not have.
const LINE_ICONS = {
  WSL: 'M4 4.5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM7 9l3 3-3 3M12.5 15.5H17',
  SSH: 'M11 13 20.5 3.5M16.5 7.5l3 3M8 11.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',
  ServiceNow: 'M8 4.5H5.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-15a1 1 0 0 0-1-1H16M9 2.5h6a1 1 0 0 1 1 1V6H8V3.5a1 1 0 0 1 1-1zM8.5 14l2.5 2.5 5-5',
  Oracle: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  Slack: 'M10 3.5 8 20.5M16 3.5l-2 17M4 8.5h16.5M3.5 15.5H20',
  'Hermes Agent': 'M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zM12 8V4M9.5 4h5M9 12.5v2M15 12.5v2M1.5 12.5v3M22.5 12.5v3',
  LinkedIn: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7.5 10.5v6M7.5 7.2v.1M11.5 16.5v-6M11.5 13.2c0-1.6 1-2.7 2.5-2.7s2.5 1.1 2.5 2.7v3.3',
  Email: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM3.5 6.5 12 13l8.5-6.5',
  other: 'M8.5 7l-5 5 5 5M15.5 7l5 5-5 5',
};
const LOGOS = new Map(Object.values(simpleIcons).filter(i => i?.path).map(i => [i.title.toLowerCase(), i]));

function logo(name, theme, x, y, size) {
  const found = LOGOS.get(name.toLowerCase());
  // Brand colour where it can be seen on the tile, plain text colour where it cannot.
  const colour = found && contrast('#' + found.hex, theme.squares[0]) >= 2.5 ? '#' + found.hex : theme.text;
  const paint = found
    ? `fill="${colour}" d="${found.path}"`
    : `fill="none" stroke="${colour}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="${LINE_ICONS[name] ?? LINE_ICONS.other}"`;
  return `<path transform="translate(${num(x)} ${num(y)}) scale(${num(size / 24)})" ${paint}/>`;
}

// Rounded squares as one path: a smaller square with a thick round-cornered outline.
// Growing the outline from 0 makes every square in the path pop from its own centre.
function squares(cells, size, radius) {
  const side = num(size - 2 * radius);
  return cells.map(([x, y]) => `M${num(x + radius)} ${num(y + radius)}h${side}v${side}h-${side}z`).join('');
}

const fontFile = weight => readFile(new URL(import.meta.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-latin-${weight}-normal.woff2`)));
const FONTS = { 400: await fontFile(400), 700: await fontFile(700) };

// GitHub shows a full-width card at about two thirds of its size, so this is 12 pixels on screen.
const SMALL = 18.5;
// A phone card is this wide instead of 1280, so the same text is 13 pixels on a phone and not 4.
const PHONE = 440;

class Card {
  constructor(name, mode, width, seconds, phone) {
    Object.assign(this, { name, mode, width, seconds, phone, edge: phone ? 24 : 40, theme: config.colours[mode] });
    this.frames = new Map();
    this.letters = { 400: new Set(), 700: new Set() };
    this.body = [];
  }

  add(markup) {
    this.body.push(markup);
  }

  at(second) {
    return `${num((100 * second) / this.seconds)}%`;
  }

  // One loop: hidden, built at second `start`, held, cleared just before the end.
  // An element's normal style must already look like `shown`: that is what people see when nothing moves.
  loop(kind, start, hidden, shown, length = 0.4) {
    const id = kind + Math.round(start * 100);
    const clear = this.seconds - 0.9 + Math.min(start, 4) * 0.1;
    this.frames.set(id, `@keyframes ${id}{0%,${this.at(start)}{${hidden}}${this.at(start + length)},${this.at(clear)}{${shown}}${this.at(clear + 0.4)},to{${hidden}}}`);
    return `class="a" style="animation-name:${id}"`;
  }

  slide(start) {
    return this.loop('f', start, 'opacity:0;transform:translateX(-12px)', 'opacity:1;transform:none');
  }

  flip(start) {
    return this.loop('t', start, 'opacity:0;transform:scaleX(0)', 'opacity:1;transform:none', 0.45).replace('class="a"', 'class="a c"');
  }

  // Squares that pop in. Each cell is [x, y, colour, second].
  pop(cells, size, radius) {
    for (const [start, group] of Map.groupBy(cells, c => Math.round(c[3] * 25) / 25)) {
      const w = num(2 * radius);
      const loop = this.loop(`p${Math.round(w * 10)}_`, start, 'opacity:0;stroke-width:0px', `opacity:1;stroke-width:${w}px`);
      this.add(`<g ${loop} stroke-width="${w}">${this.paint(group, size, radius)}</g>`);
    }
  }

  // Squares that do not move.
  still(cells, size, radius) {
    this.add(`<g stroke-width="${num(2 * radius)}">${this.paint(cells, size, radius)}</g>`);
  }

  paint(cells, size, radius) {
    return [...Map.groupBy(cells, c => c[2])].map(([colour, list]) => `<path fill="${colour}" stroke="${colour}" d="${squares(list, size, radius)}"/>`).join('');
  }

  // Empty squares, like days without a contribution.
  grid(x, y, cols, rows, pitch, size, radius) {
    this.still(Array.from({ length: cols * rows }, (_, i) => [x + (i % cols) * pitch, y + Math.floor(i / cols) * pitch, this.theme.squares[0]]), size, radius);
  }

  // `room` shrinks the text if it would be wider than that. Returns where the text ends.
  text(x, y, words, { size = 20, bold = false, fill = this.theme.text, anchor = 'start', room = Infinity, start } = {}) {
    size = Math.min(size, room / (words.length * 0.6));
    for (const letter of words) this.letters[bold ? 700 : 400].add(letter);
    const loop = start === undefined ? '' : this.slide(start);
    this.add(`<text ${loop} x="${num(x)}" y="${num(y)}" font-size="${num(size)}" fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}>${esc(words)}</text>`);
    return x + words.length * size * 0.6;
  }

  heading(label, command, result = '') {
    this.still([[this.edge, 34, this.theme.squares[3]]], 13, 2.5);
    const end = this.text(this.edge + 24, 48, label, { size: 22, bold: true });
    const room = this.width - this.edge - end - 16 - (result && 16 + result.length * SMALL * 0.6);
    const next = this.text(end + 16, 47.5, command, { size: SMALL, fill: this.theme.secondary, room });
    if (result) this.text(next + 16, 47.5, result, { size: SMALL, bold: true, fill: this.theme.squares[4] });
  }

  async svg(title) {
    const { theme, width, height } = this;
    const faces = await Promise.all(Object.entries(this.letters).filter(([, set]) => set.size).map(async ([weight, set]) => {
      const font = await subsetFont(FONTS[weight], [...set].sort().join(''), { targetFormat: 'woff2' });
      return `@font-face{font-family:M;font-weight:${weight};src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2")}`;
    }));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img"><title>${esc(title)}</title><style>${faces.join('')}`
      + 'text{font-family:M,ui-monospace,Menlo,Consolas,monospace}path{stroke-linejoin:round}'
      + `.a{animation-duration:${this.seconds}s;animation-iteration-count:infinite;animation-timing-function:cubic-bezier(.3,1.5,.6,1)}`
      + '.c{transform-box:fill-box;transform-origin:center}'
      + [...this.frames.values()].join('')
      + '@media(prefers-reduced-motion:reduce){*{animation:none!important}}'
      + `</style><rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="16" fill="${theme.card}" stroke="${theme.border}" stroke-width="2"/>${this.body.join('')}</svg>\n`;
  }
}

// ---------------------------------------------------------------- the photo, as 40x40 tones

const TONES = 7;
async function readPhoto() {
  const N = 40;
  const { data: px, info: { width: W, height: H } } = await sharp(await readFile(at(config.photo)))
    .autoOrient().flatten({ background: '#fff' }).resize(480, 480, { fit: 'inside' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  const light = i => (0.2126 * px[i * 3] + 0.7152 * px[i * 3 + 1] + 0.0722 * px[i * 3 + 2]) / 255;
  const middle = (list, part = 0.5) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * part)];

  // The background is whatever colour the picture's edge has. Fill inwards from the edge,
  // so an eye or a light patch inside the face is not mistaken for it.
  // ponytail: needs a plain background, a busy one would need real person detection.
  const edge = [];
  for (let i = 0; i < W * H; i++) if (i % W === 0 || i % W === W - 1 || i < W || i >= W * (H - 1)) edge.push(i);
  const plain = [0, 1, 2].map(k => middle(edge.map(i => px[i * 3 + k])));
  const isPlain = i => Math.hypot(...plain.map((v, k) => v - px[i * 3 + k])) < 48;
  const back = new Uint8Array(W * H);
  const todo = edge.filter(isPlain);
  for (const i of todo) back[i] = 1;
  while (todo.length) {
    const i = todo.pop(), x = i % W;
    for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < W - 1], [i - W, i >= W], [i + W, i < W * (H - 1)]]) {
      if (inside && !back[j] && isPlain(j)) { back[j] = 1; todo.push(j); }
    }
  }

  const front = [];
  for (let i = 0; i < W * H; i++) if (!back[i]) front.push(i);
  if (!front.length) throw new Error(`${config.photo} is one flat colour, so there is nothing to draw.`);
  const span = values => [middle(values, 0.005), middle(values, 0.995)];
  const [x0, x1] = span(front.map(i => i % W)), [y0, y1] = span(front.map(i => Math.floor(i / W)));
  const tones = front.map(light), usual = middle([...tones]);
  // One colour nearly everywhere means a logo. Anything else is treated as a photo.
  const isLogo = tones.filter(t => Math.abs(t - usual) < 0.12).length / tones.length > 0.8;
  const [dark, bright] = [middle(tones, 0.02), middle(tones, 0.98)];

  // A logo has to fit whole. A photo is cropped to a square that starts just above the hair.
  const side = ((isLogo ? Math.max : Math.min)(x1 - x0, y1 - y0) * 1.08) / config.photoZoom;
  const left = (x0 + x1 - side) / 2, top = isLogo ? (y0 + y1 - side) / 2 : y0 - side * 0.04;
  const cells = Array.from({ length: N * N }, (_, c) => {
    const cx = left + ((c % N) * side) / N, cy = top + (Math.floor(c / N) * side) / N;
    let hit = 0, seen = 0, tone = 0;
    for (let y = Math.round(cy); y < cy + side / N; y++) {
      for (let x = Math.round(cx); x < cx + side / N; x++, seen++) {
        if (x < 0 || y < 0 || x >= W || y >= H || back[y * W + x]) continue;
        hit++;
        tone += light(y * W + x);
      }
    }
    const cover = hit / seen;
    if (cover < (isLogo ? 0.15 : 0.5)) return null;
    return isLogo ? cover : Math.min(1, Math.max(0, (tone / hit - dark) / (bright - dark)));
  });
  return { isLogo, cells: cells.map(t => t === null ? null : Math.round(t * (TONES - 1)) / (TONES - 1)) };
}
const photo = await readPhoto();

// ---------------------------------------------------------------- the cards
// Each function draws on a card, sets its height and returns the alt text.
// c.phone is the narrow version: the same parts and text sizes, laid out below each other.

function header(c) {
  const { theme, phone } = c;
  const letters = [...config.name].slice(0, 8);
  const cols = Math.max(letters.length * 6 + 1, 27), first = Math.floor((cols - letters.length * 6 + 1) / 2);
  const room = phone ? 392 : 758, left = phone ? c.edge : 476;
  const p = room / cols, s = p * 0.88, r = p * 0.16;
  const role = phone ? wrap(config.role, 26) : [config.role];
  const lines = [config.location, config.tagline].filter(Boolean);
  const parts = lines.map(line => (phone ? wrap(line, 32) : [line]));

  // On a phone the picture goes on top, without the empty rows above and below a logo.
  const [pitch, size, radius, px, py] = phone ? [9.8, 7.9, 1.7, 25, 26] : [9.2, 7.4, 1.6, 44, 26];
  const used = photo.cells.flatMap((tone, i) => (tone === null ? [] : [Math.floor(i / 40)]));
  const [from, to] = phone && photo.isLogo ? [Math.max(0, used[0] - 3), Math.min(39, used.at(-1) + 3)] : [0, 39];
  const top = phone ? py + (to - from + 1) * pitch + 24 : (420 - (9 * p + 44 + lines.length * 32)) / 2;
  c.height = phone ? Math.round(top + 9 * p + 70 + (role.length - 1) * 32 + sum(parts.map(part => 7 + part.length * 26))) : 420;

  c.grid(px, py, 40, to - from + 1, pitch, size, radius);
  const wobble = random('photo');
  c.pop(photo.cells.flatMap((tone, i) => {
    if (tone === null) return [];
    const x = i % 40, y = Math.floor(i / 40) - from;
    // Dark mode: bright skin is the brightest square. Light mode: dark hair is the darkest one.
    const full = photo.isLogo || c.mode === 'dark' ? tone : 1 - tone;
    return [[px + x * pitch, py + y * pitch, shade(theme, full), 0.1 + ((x + y) / 78) * 1.6 + wobble() * 0.25]];
  }), size, radius);

  const when = col => 0.9 + (1.5 * col) / cols;
  const cell = (col, row) => [left + col * p, top + row * p];
  c.grid(left, top, cols, 9, p, s, r);

  // The grid opens as a random contribution graph, which goes out as the name lights up.
  const next = random(config.username);
  const noise = Array.from({ length: cols * 9 }, (_, i) => [i % cols, Math.floor(i / cols), Math.max(0, Math.floor(next() * 8) - 3)]).filter(n => n[2]);
  for (const [col, list] of Map.groupBy(noise, n => n[0])) {
    const loop = c.loop('n', when(col), 'opacity:1', 'opacity:0', 0.25);
    c.add(`<g ${loop} opacity="0" stroke-width="${num(2 * r)}">${c.paint(list.map(([x, y, level]) => [...cell(x, y), theme.squares[level]]), s, r)}</g>`);
  }
  const lit = letters.flatMap((letter, i) => pixels(letter).map(([col, row]) => [first + i * 6 + col, row + 1]));
  c.pop(lit.map(([col, row]) => [...cell(col, row), theme.squares[3], when(col) + row * 0.02]), s, r);

  // A soft light that crosses the name once it is spelled out.
  c.frames.set('light', `@keyframes light{0%,${c.at(2.9)}{opacity:1;transform:skewX(-20deg) translateX(0)}${c.at(4.3)},to{opacity:1;transform:skewX(-20deg) translateX(1150px)}}`);
  c.add(`<clipPath id="name">${lit.map(([col, row]) => { const [x, y] = cell(col, row); return `<rect x="${num(x)}" y="${num(y)}" width="${num(s)}" height="${num(s)}" rx="${num(r)}"/>`; }).join('')}</clipPath>`
    + '<linearGradient id="glow"><stop stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>'
    + `<g clip-path="url(#name)"><rect class="a" style="animation-name:light;animation-timing-function:ease-in-out" opacity="0" x="${left - 200}" y="0" width="240" height="${c.height}" fill="url(#glow)"/></g>`);

  let y = top + 9 * p + 40;
  role.forEach((line, i) => c.text(left, (y += i ? 32 : 0), line, { size: 25, bold: true, room, start: 1.5 }));
  parts.forEach((part, i) => {
    const start = 1.7 + i * 0.15;
    y += 33;
    c.pop([[left, y - 11.5, theme.squares[3], start]], 11, 2.2);
    part.forEach((line, n) => c.text(left + 24, (y += n ? 26 : 0), line, { size: 19, fill: theme.secondary, room: room - 24, start }));
  });
  return [`${config.name}: ${config.role}.`, ...lines.map(l => l.replace(/\.?$/, '.'))].join(' ');
}

function about(c) {
  const { theme, phone } = c, rows = config.about, x = phone ? 33 : 47, left = phone ? 56 : 84;
  // A phone breaks a message over a few lines, so there every commit starts at its own height.
  const texts = rows.map(row => (phone ? wrap(row.text, 31) : [row.text]));
  const tops = rows.map((_, i) => (phone ? 94 + sum(texts.slice(0, i).map(text => 44 + text.length * 26)) : 106 + i * 47));
  c.height = tops.at(-1) + (phone ? 34 + texts.at(-1).length * 26 : 48);
  c.heading('about', 'git log --graph');
  const when = i => 0.4 + i * 0.3;
  c.add(`<path ${c.loop('l', when(0), 'stroke-dashoffset:1', 'stroke-dashoffset:0', when(rows.length - 1) - when(0) + 0.01).replace('style="', 'style="animation-timing-function:linear;')} d="M${x} ${tops[0]}V${tops.at(-1)}" pathLength="1" stroke-dasharray="1" stroke="${theme.squares[3]}" stroke-width="3" fill="none"/>`);
  // Every line uses the same size: the largest one that fits the longest line.
  const head = '(HEAD -> main) ';
  const longest = Math.max(...rows.map((row, i) => 9 + (i ? 0 : head.length) + row.text.length + 2 + row.date.length));
  const size = phone ? SMALL : Math.min(21, 1156 / (longest * 0.6)), step = size * 0.6;
  rows.forEach((row, i) => {
    const y = tops[i], start = when(i), base = y + size * 0.35;
    c.pop([[x - 9, y - 9, theme.squares[3], start]], 18, 3.5);
    if (!i) c.pop([[x - 5, y - 5, theme.card, start]], 10, 2);
    c.text(left, base, sha1(row.text).slice(0, 7), { size, fill: theme.secondary, start });
    if (!i) c.text(left + 8.7 * step, base, head.trim(), { size, bold: true, fill: theme.squares[4], start });
    if (phone) texts[i].forEach((line, n) => c.text(left, base + 29 + n * 26, line, { size: 19, bold: !i, room: 360, start }));
    else c.text(left + (8.7 + (i ? 0 : head.length)) * step, base, row.text, { size, bold: !i, start });
    c.text(c.width - c.edge, base, row.date, { size: Math.min(size, SMALL), fill: theme.secondary, anchor: 'end', room: phone && !i ? 98 : Infinity, start });
  });
  return `About, as a git log. ${rows.map(row => `${row.date}: ${row.text}`).join('. ')}.`;
}

function stack(c) {
  const { theme, phone } = c, tools = config.stack.slice(0, 16);
  // Eight square tiles in a row, or two wide ones on a phone.
  const [cols, w, h, across, down] = phone ? [2, 190, 56, 202, 68] : [8, 141, 141, 1059 / 7, 1059 / 7];
  c.height = 78 + Math.ceil(tools.length / cols) * down + (phone ? 12 : 26);
  c.heading('stack', 'ls ~/stack | wc -l', String(tools.length));
  tools.forEach((name, i) => {
    const x = c.edge + (i % cols) * across, y = 78 + Math.floor(i / cols) * down;
    const picture = phone ? logo(name, theme, x + 12, y + 14, 28) : logo(name, theme, x + w / 2 - 26, y + 26, 52);
    c.add(`<g ${c.flip(0.3 + i * 0.09)}><rect x="${num(x)}" y="${num(y)}" width="${w}" height="${h}" rx="14" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="2"/>${picture}`);
    if (phone) c.text(x + 50, y + 34.5, name, { size: SMALL, bold: true, room: w - 58 });
    else c.text(x + w / 2, y + 113, name, { size: SMALL, bold: true, anchor: 'middle', room: w - 14 });
    c.add('</g>');
  });
  return `Stack: ${tools.join(', ')}.`;
}

function stats(c) {
  const { theme, phone } = c;
  const [first, step, pitch, floor] = phone ? [63, 78.5, 22, 300] : [95, 110, 26, 336], size = pitch - 3.5;
  c.height = floor + 64;
  c.heading('stats', 'public, log scale', SAMPLE_LABEL);
  const towers = [['commits', data.commits], ['PRs', data.prs], ['issues', data.issues], ['stars', data.stars], ['repos', data.repos]];
  const biggest = Math.max(...towers.map(t => t[1]));
  towers.forEach(([label, value], t) => {
    const middle = first + t * step, left = middle - (3 * pitch - 3.5) / 2, total = blocks(value, biggest, 24);
    for (let i = 0; i < total; i++) {
      const start = 0.3 + t * 0.22 + i * 0.05;
      const x = left + [1, 0, 2][i % 3] * pitch, y = floor - (Math.floor(i / 3) + 1) * pitch + 3.5;
      const colour = shade(theme, 0.35 + (0.65 * i) / 23);
      c.add(`<rect ${c.loop('d', start, 'opacity:0;transform:translateY(-70px)', 'opacity:1;transform:none')} x="${num(x)}" y="${num(y)}" width="${size}" height="${size}" rx="4" fill="${colour}"/>`);
    }
    c.add(`<rect x="${num(left)}" y="${floor + 5}" width="${num(3 * pitch - 3.5)}" height="3" rx="1.5" fill="${theme.squares[0]}"/>`);
    c.text(middle, floor - Math.ceil(total / 3) * pitch - 12, count(value), { size: 27, bold: true, anchor: 'middle', room: step - 6, start: 0.4 + t * 0.22 + total * 0.05 });
    c.text(middle, floor + 34, label, { size: SMALL, fill: theme.secondary, anchor: 'middle' });
  });
  return `${SAMPLE_LABEL && 'Sample data. '}Public GitHub activity: ${plural(data.commits, 'commit')}, ${plural(data.prs, 'pull request')}, ${plural(data.issues, 'issue')}, ${plural(data.stars, 'star')}, ${count(data.repos)} ${data.repos === 1 ? 'repository' : 'repositories'}.`;
}

function languages(c) {
  const { theme, phone } = c;
  c.heading('languages', '1 square = 1%', SAMPLE_LABEL);
  const top = data.languages.slice(0, 6), rest = data.languages.slice(6);
  const rows = rest.length ? [...top, { name: 'Other', size: sum(rest.map(l => l.size)) }] : top;
  const percent = share(rows.map(l => l.size));
  const colour = i => (rows[i].name === 'Other' ? mix(theme.secondary, theme.card, 0.35) : shade(theme, 1 - i / Math.max(1, top.length - 1)));
  // 10 x 10 squares with the names beside them, or 20 x 5 with the names below on a phone.
  c.height = phone ? 206 + Math.ceil(rows.length / 2) * 36 : 400;
  const [cols, pitch, size, radius] = phone ? [20, 19.6, 16.8, 3] : [10, 28, 24.5, 4];
  c.grid(c.edge, 82, cols, 100 / cols, pitch, size, radius);
  let n = 0;
  const when = i => 0.3 + i * 0.022;
  const cells = rows.flatMap((_, i) => Array.from({ length: percent[i] }, () => {
    const cell = [c.edge + (n % cols) * pitch, 82 + Math.floor(n / cols) * pitch, colour(i), when(n)];
    n++;
    return cell;
  }));
  c.pop(cells, size, radius);
  let before = 0;
  rows.forEach((row, i) => {
    const [x, y, gap, end, room] = phone ? [c.edge + (i % 2) * 208, 218 + Math.floor(i / 2) * 36, 26, 184, 116] : [352, 104 + i * 40, 30, 238, 140];
    const start = when(before);
    before += percent[i];
    c.pop([[x, y - 14, colour(i), start]], 17, 3.2);
    c.text(x + gap, y, row.name, { size: 19, room, start });
    c.text(x + end, y, percent[i] ? `${percent[i]}%` : '<1%', { size: 19, bold: true, anchor: 'end', start });
  });
  return `${SAMPLE_LABEL && 'Sample data. '}Languages in public repositories: ${rows.map((row, i) => `${row.name} ${percent[i] || 'under 1'}%`).join(', ')}.`;
}

function streak(c) {
  const { theme, phone } = c, { days } = data, { longest, current } = streaks(days);
  c.heading('streak', 'last 12 months', SAMPLE_LABEL);
  const offset = new Date(days[0].date).getUTCDay();
  const weekOf = i => Math.floor((i + offset) / 7), weeks = weekOf(days.length - 1) + 1;
  // A phone shows the year as two half years, one below the other.
  const across = phone ? Math.ceil(weeks / 2) : weeks;
  const [pitch, size, radius, left, top] = phone ? [392 / across, 326 / across, 2.4, c.edge, 114] : [17.6, 14.6, 2.8, 40, 126];
  const spot = week => [left + (week % across) * pitch, top + Math.floor(week / across) * (7 * pitch + 40)];
  const cell = i => [spot(weekOf(i))[0], spot(weekOf(i))[1] + ((i + offset) % 7) * pitch];
  const month = (iso, options) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'UTC', ...options });

  let labelled = -4;
  days.forEach((day, i) => {
    const week = weekOf(i), [x, y] = spot(week);
    // Only where a month starts, and never two labels on top of each other.
    if (!day.date.endsWith('-01') || week - labelled < 3 || week % across > across - 3) return;
    labelled = week;
    c.text(x, y - 14, month(day.date, { month: 'short' }), { size: SMALL, fill: theme.secondary });
  });

  // The year in the lower shades first. The fullest shade is kept for the longest streak.
  c.still(days.map((_, i) => [...cell(i), theme.squares[0]]), size, radius);
  c.pop(days.flatMap((day, i) => (day.level ? [[...cell(i), shade(theme, ((day.level - 1) / 3) * 0.667), 0.3 + (weekOf(i) * 17.6) / 930 + (i % 7) * 0.02]] : [])), size, radius);
  const begin = days.indexOf(longest[0]), step = Math.min(0.06, 3 / (longest.length || 1));
  c.pop(longest.map((_, i) => [...cell(begin + i), theme.squares[4], 1.8 + i * step]), size, radius);

  const y = spot(weeks - 1)[1] + 7 * pitch + 30;
  let x = c.text(left, y, 'less', { size: SMALL, fill: theme.secondary }) + 10;
  c.still([theme.squares[0], ...[0, 1, 2, 3].map(l => shade(theme, (l / 3) * 0.667))].map((colour, i) => [x + i * pitch, y - 13, colour]), size, radius);
  x = c.text(x + 5 * pitch + 6, y, 'more', { size: SMALL, fill: theme.secondary }) + (phone ? 28 : 36);
  c.still([[x, y - 13, theme.squares[4]]], size, radius);
  c.text(x + (phone ? 20 : 26), y, 'longest streak', { size: SMALL, fill: theme.secondary });

  const range = run => (run.length ? `${month(run[0].date, { month: 'short', day: 'numeric' })} - ${month(run.at(-1).date, { month: 'short', day: 'numeric' })}` : 'starts with the next commit');
  const facts = [
    [count(data.contributions), 'contributions', `${month(days[0].date, { month: 'short', year: 'numeric' })} - ${month(days.at(-1).date, { month: 'short', year: 'numeric' })}`],
    [plural(current.length, 'day'), 'current streak', range(current)],
    [plural(longest.length, 'day'), 'longest streak', range(longest)],
  ];
  // Beside the graph, or below it on a phone with the number in front of its label.
  c.height = phone ? Math.round(y + 260) : 330;
  c.add(`<path d="${phone ? `M${left} ${num(y + 30)}H${c.width - left}` : 'M1001 40V290'}" stroke="${theme.border}" stroke-width="2"/>`);
  facts.forEach(([value, label, dates], i) => {
    const start = [0.6, 1.2, 1.8][i], line = phone ? y + 82 + i * 72 : 62 + i * 92;
    const [at, below] = phone ? [184, line - 12] : [1030, line + 25];
    c.text(phone ? left : at, line, value, { size: 31, bold: true, fill: i === 2 ? theme.squares[4] : theme.text, room: phone ? 150 : Infinity, start });
    c.text(at, below, label, { size: SMALL, start });
    c.text(at, below + 22, dates, { size: SMALL, fill: theme.secondary, room: phone ? 232 : 214, start });
  });
  return `${SAMPLE_LABEL && 'Sample data. '}${facts.map(([value, label, dates]) => `${label}: ${value} (${dates})`).join(', ')}.`;
}

function projectsHeading(c) {
  const { theme, phone } = c;
  c.height = phone ? 104 : 82;
  c.heading('projects', 'ls ~/projects | wc -l', String(projects.length));
  // A row of squares at the end of the line, or below it on a phone.
  const [n, pitch, top] = phone ? [20, 19.6, 65] : [21, 19, 33];
  const left = c.width - c.edge - n * pitch + 3;
  c.grid(left, top, n, 1, pitch, 15.6, 3);
  c.pop(Array.from({ length: n }, (_, i) => [left + i * pitch, top, shade(theme, i / (n - 1)), 0.2 + i * 0.05]), 15.6, 3);
  return 'Projects';
}

const project = (p, i) => c => {
  const { theme, phone } = c, delay = i * 0.15;
  const lines = wrap(p.text, phone ? 34 : 38);
  // Computer: everything to the right of the big letter, language and tags in one row below.
  // Phone: name and language to the right of a smaller letter, sentence and tags below.
  const [lx, ly, pitch, size, radius] = phone ? [24, 30, 11, 9.4, 2] : [36, 34, 15, 12.8, 2.6];
  const [name, sentence, language] = phone ? [[119, 68], [24, 164], [119, 103]] : [[168, 60], [168, 95], [36, 211]];
  const y = phone ? 184 + lines.length * 27 : 211, start = 0.8 + delay;
  c.height = y + 35;
  c.grid(lx, ly, 7, 9, pitch, size, radius);
  c.pop(pixels(p.name[0]).map(([col, row]) => [lx + (col + 1) * pitch, ly + (row + 1) * pitch, theme.squares[3], 0.2 + delay + (col + row) * 0.05]), size, radius);
  c.text(...name, p.name, { size: 27, bold: true, room: phone ? 297 : 426, start: 0.4 + delay });
  lines.forEach((line, n) => c.text(sentence[0], sentence[1] + n * 27, line, { size: 19, fill: theme.secondary, room: c.width - 24 - sentence[0], start: 0.5 + delay + n * 0.1 }));

  const dot = data.languages.find(l => l.name === p.language)?.color ?? theme.squares[3];
  c.pop([[language[0], language[1] - 13, dot, start]], 15, 3);
  const after = c.text(language[0] + 24, language[1], p.language, { size: SMALL, start }) + 20;
  let x = phone ? lx : after;
  for (const tag of p.tags.slice(0, 3)) {
    const width = tag.length * SMALL * 0.6 + 20;
    if (x + width > c.width - (phone ? 24 : 32)) break;
    c.add(`<g ${c.slide(start)}><rect x="${num(x)}" y="${y - 21}" width="${num(width)}" height="31" rx="7" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1.5"/>`);
    c.text(x + width / 2, y, tag, { size: SMALL, fill: theme.secondary, anchor: 'middle' });
    c.add('</g>');
    x += width + 10;
  }
  return `${p.name}: ${p.text} ${p.language}; ${p.tags.join(', ')}.`;
};

const link = name => c => {
  const { theme, phone } = c;
  c.width = phone ? 216 : 295;
  c.height = 88;
  c.add(`<g ${c.flip(0.3)}><rect x="18" y="18" width="52" height="52" rx="9" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="2"/>${logo(name, theme, 29, 29, 30)}</g>`);
  c.text(88, 51, name, { size: 21, bold: true, start: 0.6 });
  return name;
};

function footer(c) {
  const { theme } = c;
  c.height = 176;
  c.text(c.edge, 54, '$', { size: 22, bold: true, fill: theme.squares[4] });
  c.text(c.edge + 26, 54, 'git push origin main', { size: 22, bold: true, start: 0.2 });
  const n = c.phone ? 20 : 56, pitch = (c.width - 2 * c.edge) / n, size = pitch * 0.84, left = c.edge + 1.5;
  c.grid(left, 78, n, 1, pitch, size, 3.4);
  c.pop(Array.from({ length: n }, (_, i) => [left + i * pitch, 78, shade(theme, 0.33 + (0.67 * i) / (n - 1)), 0.7 + i * (c.phone ? 0.11 : 0.04)]), size, 3.4);
  c.text(c.edge, 138, 'Everything up-to-date', { size: 22, bold: true, fill: theme.squares[4], start: 3 });
  return 'git push origin main: Everything up-to-date.';
}

// ---------------------------------------------------------------- draw everything

const LINK_NAMES = { instagram: 'Instagram', github: 'GitHub', linkedin: 'LinkedIn', email: 'Email' };
const links = Object.entries(LINK_NAMES).filter(([key]) => config.links[key]);
const projects = config.projects.slice(0, 4);
const plan = [
  ['header', 1280, 14, header],
  ['about', 1280, 13, about],
  ['stack', 1280, 13, stack],
  ['stats', 630, 12, stats],
  ['languages', 630, 12, languages],
  ['streak', 1280, 14, streak],
  ['projects', 1280, 13, projectsHeading],
  ...projects.map((p, i) => [`project-${i + 1}`, 630, 13, project(p, i)]),
  ...links.map(([key, name]) => [`link-${key}`, 295, 12, link(name)]),
  ['footer', 1280, 12, footer],
];

await rm(at('cards/'), { recursive: true, force: true });
await mkdir(at('cards/'), { recursive: true });
const alt = {};
for (const [name, width, seconds, draw] of plan) {
  for (const mode of ['light', 'dark']) {
    for (const phone of [false, true]) {
      const card = new Card(name, mode, phone ? PHONE : width, seconds, phone);
      alt[name] = draw(card);
      await writeFile(at(`cards/${name}-${phone ? 'phone-' : ''}${mode}.svg`), await card.svg(alt[name]));
    }
  }
}

// Below 1012 pixels GitHub's column is too narrow for the wide cards, so people there get the phone ones.
// "prefers-color-scheme:dark" has no space in the phone line on purpose: GitHub's own script takes over every
// rule written with the space and drops its max-width part, which would show phone cards on a computer.
const picture = (name, width, phoneWidth = 480) => {
  const source = (media, kind, size = '') => `<source media="${media}" srcset="profile/cards/${name}-${kind}.svg"${size}>`;
  return '<picture>'
    + source('(max-width: 1011px) and (prefers-color-scheme:dark)', 'phone-dark', ` width="${phoneWidth}"`)
    + source('(max-width: 1011px)', 'phone-light', ` width="${phoneWidth}"`)
    + source('(prefers-color-scheme: dark)', 'dark')
    + `<img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt[name])}"></picture>`;
};
const linked = (url, ...card) => `<a href="${esc(url)}">${picture(...card)}</a>`;
const address = (key, value) => (key === 'email' && !value.startsWith('mailto:') ? `mailto:${value}` : value);

await writeFile(at('../README.md'), `<!-- Written by profile/render.mjs. Edit profile/config.json, not this file. -->
<p align="center">
${[
    picture('header', '100%'), picture('about', '100%'), picture('stack', '100%'),
    picture('stats', '49%'), picture('languages', '49%'), picture('streak', '100%'), picture('projects', '100%'),
    ...projects.map((p, i) => linked(p.url, `project-${i + 1}`, '49%')),
    ...links.map(([key]) => linked(address(key, config.links[key]), `link-${key}`, '23%', '49%')),
    picture('footer', '100%'),
  ].join('\n')}
</p>
`);
console.log(`Drew ${plan.length} cards for computer and phone, in light and dark${data.sample ? ' with SAMPLE DATA' : ''}, and wrote README.md.`);
