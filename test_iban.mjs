// Test suite for main.ts (bulk IBAN validator).
// Only node:assert, node:child_process, node:fs, node:os, node:path.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAIN = path.join(path.dirname(process.argv[1]), 'main.ts');
const NODE = process.execPath;

let checks = 0;
function eq(actual, expected, label) {
  assert.strictEqual(actual, expected, label);
  checks++;
}

function runStdin(input, opts = {}) {
  const r = spawnSync(NODE, [MAIN], { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...opts });
  assert.strictEqual(r.status, 0, 'exit status' + (r.stderr ? ': ' + r.stderr : ''));
  return r.stdout;
}

// Independent reference: strip spaces, uppercase, regex, BigInt mod 97.
function reference(input) {
  const lines = input.split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const out = [];
  for (let line of lines) {
    if (line.endsWith('\r')) line = line.slice(0, -1);
    let s = '';
    for (const ch of line) {
      if (ch === ' ') continue;
      s += ch >= 'a' && ch <= 'z' ? ch.toUpperCase() : ch;
    }
    if (s.length < 2 || !(s[0] >= 'A' && s[0] <= 'Z') || !(s[1] >= 'A' && s[1] <= 'Z')) {
      out.push('XX INVALID');
      continue;
    }
    const cc = s.slice(0, 2);
    let valid = false;
    if (s.length >= 15 && s.length <= 34 && /^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(s)) {
      const rearr = s.slice(4) + s.slice(0, 4);
      let num = '';
      for (const ch of rearr) num += ch >= '0' && ch <= '9' ? ch : String(ch.charCodeAt(0) - 55);
      valid = BigInt(num) % 97n === 1n;
    }
    out.push(cc + (valid ? ' VALID' : ' INVALID'));
  }
  return out.length ? out.map((l) => l + '\n').join('') : '';
}

// 1. Public sample, exact, via stdin.
const sampleIn = 'GB82 WEST 1234 5698 7654 32\nDE89 3704 0044 0532 0130 01\n12345\n';
const sampleOut = 'GB VALID\nDE INVALID\nXX INVALID\n';
eq(runStdin(sampleIn), sampleOut, 'public sample via stdin');

// 2. Known valid IBANs.
eq(
  runStdin('GB29 NWBK 6016 1331 9268 19\nDE89 3704 0044 0532 0130 00\nFR14 2004 1010 0505 0001 3M02 606\nCH93 0076 2011 6238 5295 7\n'),
  'GB VALID\nDE VALID\nFR VALID\nCH VALID\n',
  'known valid IBANs'
);

// 3. Checksum off by one.
eq(runStdin('DE89 3704 0044 0532 0130 01\nGB82 WEST 1234 5698 7654 33\n'), 'DE INVALID\nGB INVALID\n', 'checksum off by one');

// 4. Lowercase and extra spaces.
eq(runStdin('gb82 west 1234 5698 7654 32\n   GB82WEST12345698765432   \n'), 'GB VALID\nGB VALID\n', 'lowercase and extra spaces');

// 5. Length boundaries 14 and 35 (all check digits pass length gate only).
eq(runStdin('GB00' + '0'.repeat(10) + '\n' + 'GB00' + '0'.repeat(31) + '\n'), 'GB INVALID\nGB INVALID\n', 'lengths 14 and 35');
eq(runStdin('GB00' + '0'.repeat(11) + '\n'), 'GB INVALID\n', 'length 15 keeps format but not checksum');

// 6. Bad characters.
eq(
  runStdin('GB82-WEST-1234-5698-7654-32\nGB82\tWEST12345698 7654 32\nGB82_WEST12345698765432\n'),
  'GB INVALID\nGB INVALID\nGB INVALID\n',
  'bad characters dash/tab/underscore'
);
eq(runStdin('GB82 WEST 1234 5698 7654 32\x0b\n'), 'GB INVALID\n', 'vertical tab is not a line ending');

// 7. XX cases.
eq(
  runStdin('GB82WEST12345698765432\n\nGB82WEST12345698765432\n'),
  'GB VALID\nXX INVALID\nGB VALID\n',
  'interior empty line'
);
eq(runStdin('1GB82WEST12345698765432\nG182WEST12345698765432\n   \n\n'), 'XX INVALID\nXX INVALID\nXX INVALID\nXX INVALID\n', 'XX cases');
eq(runStdin(''), '', 'empty input');

// 8. CRLF.
eq(runStdin('GB82WEST12345698765432\r\nDE89370400440532013000\r\n'), 'GB VALID\nDE VALID\n', 'CRLF input');

// 9. No trailing newline.
eq(runStdin('GB82WEST12345698765432'), 'GB VALID\n', 'no trailing newline');

// 10. Differential fuzz against the reference.
let seed = 0x2f6e2b1;
function rnd() {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}
function ri(k) {
  return Math.floor(rnd() * k);
}
const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const junk = ['-', '_', '\t', ' ', ' ', ' ', '\r', '!', '.', '/', 'a', 'z', '0', '9'];
function randIbanLike() {
  const t = rnd();
  if (t < 0.08) return '';
  if (t < 0.18) return String(ri(100000));
  let cc = letters[ri(26)] + letters[ri(26)];
  if (t > 0.93) cc = String(ri(10)) + letters[ri(26)];
  else if (t > 0.88) cc = letters[ri(26)] + String(ri(10));
  const len = 2 + ri(30);
  let body = String(ri(100));
  for (let k = 0; k < len; k++) {
    const u = rnd();
    if (u < 0.72) body += String(ri(10));
    else if (u < 0.88) body += letters[ri(26)];
    else if (u < 0.95) body += letters[ri(26)].toLowerCase();
    else body += junk[ri(junk.length)];
  }
  return cc + body;
}
const fuzzLines = [];
for (let k = 0; k < 4000; k++) {
  let line = randIbanLike();
  if (rnd() < 0.5) {
    let spaced = '';
    for (let j = 0; j < line.length; j++) {
      spaced += line[j];
      if (j % 4 === 3 && rnd() < 0.7) spaced += ' ';
    }
    line = spaced;
  }
  fuzzLines.push(line);
}
const fuzzIn = fuzzLines.join('\n') + '\n' + fuzzLines.slice(0, 500).join('\r\n');
eq(runStdin(fuzzIn), reference(fuzzIn), 'differential fuzz vs reference');

// 11. Batch mode: temp input dir with two .in files and env vars.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iban-test-'));
const inDir = path.join(tmp, 'in');
const outDir = path.join(tmp, 'out');
fs.mkdirSync(inDir);
fs.writeFileSync(path.join(inDir, 'alpha.in'), 'GB82WEST12345698765432\n');
fs.writeFileSync(path.join(inDir, 'beta.in'), '12345\nDE89370400440532013000\n');
fs.writeFileSync(path.join(inDir, 'notes.txt'), 'ignored');
const batchEnv = { ...process.env, MAKEFUN_INPUT_DIR: inDir, MAKEFUN_OUTPUT_DIR: outDir };
let r = spawnSync(NODE, [MAIN], { encoding: 'utf8', env: batchEnv, cwd: tmp });
eq(r.status, 0, 'batch exit status');
eq(fs.readFileSync(path.join(outDir, 'alpha.out'), 'utf8'), 'GB VALID\n', 'batch alpha.out');
eq(fs.readFileSync(path.join(outDir, 'beta.out'), 'utf8'), 'XX INVALID\nDE VALID\n', 'batch beta.out');
eq(fs.readdirSync(outDir).sort().join(','), 'alpha.out,beta.out', 'batch only .in files processed');

// 12. argv case id.
fs.rmSync(outDir, { recursive: true, force: true });
r = spawnSync(NODE, [MAIN, 'alpha'], { encoding: 'utf8', env: batchEnv, cwd: tmp });
eq(r.status, 0, 'argv id exit status');
eq(fs.readdirSync(outDir).join(','), 'alpha.out', 'argv id only one file');
eq(fs.readFileSync(path.join(outDir, 'alpha.out'), 'utf8'), 'GB VALID\n', 'argv id content');
fs.rmSync(outDir, { recursive: true, force: true });
r = spawnSync(NODE, [MAIN, 'beta.in'], { encoding: 'utf8', env: batchEnv, cwd: tmp });
eq(r.status, 0, 'argv id with .in suffix exit status');
eq(fs.readdirSync(outDir).join(','), 'beta.out', 'argv id .in suffix stripped');
eq(fs.readFileSync(path.join(outDir, 'beta.out'), 'utf8'), 'XX INVALID\nDE VALID\n', 'argv id .in content');

// 13. Big corpus timing.
const bigLines = [];
let nGb = 0;
let nDe = 0;
let nXx = 0;
for (let k = 0; k < 300000; k++) {
  const u = rnd();
  if (u < 0.7) { bigLines.push('GB82 WEST 1234 5698 7654 32'); nGb++; }
  else if (u < 0.9) { bigLines.push('DE89 3704 0044 0532 0130 01'); nDe++; }
  else { bigLines.push('12345'); nXx++; }
}
const bigIn = bigLines.join('\n') + '\n';
const t0 = process.hrtime.bigint();
const bigOut = runStdin(bigIn);
const bigMs = Number(process.hrtime.bigint() - t0) / 1e6;
eq(bigOut.split('\n').length - 1, bigLines.length, 'big corpus line count');
function count(hay, needle) {
  let c = 0;
  let p = 0;
  while ((p = hay.indexOf(needle, p)) !== -1) { c++; p += needle.length; }
  return c;
}
eq(count(bigOut, 'GB VALID\n'), nGb, 'big corpus GB VALID count');
eq(count(bigOut, 'DE INVALID\n'), nDe, 'big corpus DE INVALID count');
eq(count(bigOut, 'XX INVALID\n'), nXx, 'big corpus XX INVALID count');

fs.rmSync(tmp, { recursive: true, force: true });

console.log('PASS all ' + checks + ' checks');
console.log('big corpus (' + bigLines.length + ' lines, ' + bigIn.length + ' bytes) via stdin: ' + bigMs.toFixed(1) + ' ms wall');
