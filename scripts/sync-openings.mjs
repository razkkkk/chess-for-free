import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';

const FILES = ['a', 'b', 'c', 'd', 'e'];
const BASE_URL = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const OUT_FILE = path.resolve('src/data/openingsBook.json');

async function main() {
  /** @type {Record<string, string>} */
  const book = {};

  for (const letter of FILES) {
    const url = `${BASE_URL}/${letter}.tsv`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    }
    const tsv = await res.text();
    const lines = tsv.trim().split('\n');

    for (let i = 1; i < lines.length; i++) {
      const [eco, name, pgn] = lines[i].split('\t');
      if (!eco || !name || !pgn) continue;
      const chess = new Chess();
      chess.loadPgn(pgn);
      const history = chess.history({ verbose: true });
      const label = `${eco.trim()} ${name.trim()}`;

      for (let k = 0; k < history.length; k++) {
        const epd = history[k].after.split(' ').slice(0, 4).join(' ');
        // Prefer exact leaf line label over earlier generic prefix, otherwise keep earliest match
        if (k === history.length - 1 || !book[epd]) {
          book[epd] = label;
        }
      }
    }
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(book), 'utf8');
  console.log(`Wrote ${Object.keys(book).length} CC0 opening positions to ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
