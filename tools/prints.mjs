// The words on the finished pictures: in the jersey, ticket and patch styles no two
// lines may run into each other or off the picture, for every team, school and
// character, with a short and a long name. (The date once sat on the slogan of every
// jersey.) Paints inside the browser with the real render.js and watches fillText.
// Run: node tools/prints.mjs
import {serve} from './serve.mjs';
import {launch, engine} from './browser.mjs';
import {phones, report, open} from './kit.mjs';

const r = report(`prints (${engine})`);
const server = await serve();
const browser = await launch();
const {context, page} = await open(browser, server.url, phones.desktop, r.problems, 'prints');

async function scan([names, from, to]) {
  const render = document.querySelector('link[href*="/render.js"]').href;
  const list = document.querySelector('link[href*="/teams.js"]').href;
  const {paint, layout} = await import(render);
  const {teams, logos, logoVersion} = await import(list);
  const photo = document.createElement('canvas');
  photo.width = 300;
  photo.height = 400;
  const found = [];
  let lines = null;
  let target = null;
  const fill = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
    if (lines && this.canvas === target && this.globalAlpha > .3 && String(text).trim()) {
      const box = this.measureText(text);
      const t = this.getTransform();
      const corner = (px, py) => [t.a * px + t.c * py + t.e, t.b * px + t.d * py + t.f];
      const [l, right, up, down] = [x - box.actualBoundingBoxLeft, x + box.actualBoundingBoxRight, y - box.actualBoundingBoxAscent, y + box.actualBoundingBoxDescent];
      lines.push({text: String(text), at: [corner(l, up), corner(right, up), corner(right, down), corner(l, down)]});
    }
    return fill.call(this, text, x, y);
  };
  // How deep two turned boxes overlap (0 when some side separates them).
  const depth = (a, b) => {
    let least = Infinity;
    for (const box of [a, b]) {
      for (let i = 0; i < 4; i++) {
        const p = box[i];
        const q = box[(i + 1) % 4];
        const n = [q[1] - p[1], p[0] - q[0]];
        const size = Math.hypot(n[0], n[1]) || 1;
        const span = points => {
          const along = points.map(point => (point[0] * n[0] + point[1] * n[1]) / size);
          return [Math.min(...along), Math.max(...along)];
        };
        const [a0, a1] = span(a);
        const [b0, b1] = span(b);
        const over = Math.min(a1, b1) - Math.max(a0, b0);
        if (over <= 0) return 0;
        least = Math.min(least, over);
      }
    }
    return least;
  };
  const load = team => new Promise(resolve => {
    if (!logos[team.id]) return resolve(null);
    const logo = new Image();
    logo.onload = () => {
      logo.photoStill = /\.jpe?g$/i.test(logos[team.id]);
      resolve(logo);
    };
    logo.onerror = () => resolve(null);
    logo.src = `./assets/logos/${logos[team.id]}?v=${logoVersion}`;
  });
  target = document.createElement('canvas');
  for (const team of teams.slice(from, to)) {
    const logo = await load(team);
    for (const style of ['jersey', 'ticket', 'patch']) {
      for (const name of names) {
        const L = layout(style, 3, 4, 1000);
        lines = [];
        paint(target, photo, team, style, {name, customName: name, number: '88', slogan: team.slogan, date: '2026.12.22', seed: 1, cardRules: 2},
          L, {x: .5, y: .5, logo, mark: true});
        const drawn = lines;
        lines = null;
        drawn.forEach((one, i) => {
          if (one.at.some(([x, y]) => x < -2 || y < -2 || x > target.width + 2 || y > target.height + 2)) found.push(`${team.id} ${style}: "${one.text}" runs off the picture`);
          for (const two of drawn.slice(i + 1)) {
            if (one.text.includes(two.text) || two.text.includes(one.text)) continue;
            if (depth(one.at, two.at) > 3) found.push(`${team.id} ${style}: "${one.text}" runs into "${two.text}"`);
          }
        });
      }
    }
  }
  CanvasRenderingContext2D.prototype.fillText = fill;
  return {total: teams.length, found};
}

let total = 1;
for (let from = 0; from < total; from += 60) {
  const part = await page.evaluate(scan, [['MIA', 'ALEXANDER WANG'], from, from + 60]);
  total = part.total;
  // One line for each kind of clash is enough to find it.
  for (const line of part.found.slice(0, 12)) r.problems.push(line);
}
r.check(total > 100, `only ${total} themes were checked`);

await context.close();
await browser.close();
server.close();
r.finish();
