// Fastest bulk IBAN checksum validator.
// Plain CommonJS JavaScript (valid TypeScript), node:fs only.
//
// One pass over the raw input bytes: no split, no regex, no per-line strings.
// The mod-97 remainder is folded incrementally with small lookup tables, and
// two consecutive digits are folded with a single table lookup.
const fs = require('node:fs');

const IN_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const VALID_TAIL = Buffer.from(' VALID\n');     // 7 bytes
const INVALID_TAIL = Buffer.from(' INVALID\n'); // 9 bytes
const XX_LINE = Buffer.from('XX INVALID\n');    // 11 bytes

// (r * 10 + d) % 97 for r < 97, d < 10
const MOD_D1 = new Uint8Array(970);
for (let r = 0; r < 97; r++) {
  for (let d = 0; d < 10; d++) MOD_D1[r * 10 + d] = (r * 10 + d) % 97;
}
// (r * 100 + v) % 97 for r < 97, v < 100 (a letter is a two-digit value 10..35)
const MOD_D2 = new Uint8Array(9700);
for (let r = 0; r < 97; r++) {
  for (let v = 0; v < 100; v++) MOD_D2[r * 100 + v] = (r * 100 + v) % 97;
}

function processBuffer(input) {
  const n = input.length;
  let cap = n + 16;
  let out = Buffer.allocUnsafe(cap);
  let o = 0;
  let i = 0;
  const first4 = new Uint8Array(4);

  while (i < n) {
    // Room for the longest line ("XX INVALID\n" = 11 bytes) plus slack.
    if (o + 16 > cap) {
      const cap2 = cap * 2;
      const out2 = Buffer.allocUnsafe(cap2);
      out.copy(out2, 0, 0, o);
      out = out2;
      cap = cap2;
    }

    let pos = 0;
    let rem = 0;
    let fmt = 1;
    let c0 = 0;
    let c1 = 0;
    let l0 = 0;
    let l1 = 0;

    while (i < n) {
      let b = input[i];
      if (b === 10) { i++; break; } // '\n' ends the line
      if (b === 32) { i++; continue; } // strip only ASCII space
      if (b === 13 && (i + 1 === n || input[i + 1] === 10)) {
        // trailing '\r' belongs to the line ending
        i += i + 1 === n ? 1 : 2;
        break;
      }
      i++;
      if (b >= 97 && b <= 122) b -= 32; // ASCII lowercase -> uppercase

      if (pos === 0) {
        c0 = b;
        l0 = b >= 65 && b <= 90 ? 1 : 0;
      } else if (pos === 1) {
        c1 = b;
        l1 = b >= 65 && b <= 90 ? 1 : 0;
      }

      if (pos < 4) {
        // head: two letters then two digits
        first4[pos] = b;
        if (pos < 2) {
          if (b < 65 || b > 90) fmt = 0;
        } else if (b < 48 || b > 57) {
          fmt = 0;
        }
        pos++;
        continue;
      }

      pos++;
      if (b >= 48 && b <= 57) {
        // fold two consecutive digits at once when possible
        if (i < n) {
          const c = input[i];
          if (c >= 48 && c <= 57) {
            i++;
            pos++;
            rem = MOD_D2[rem * 100 + (b - 48) * 10 + c - 48];
            continue;
          }
        }
        rem = MOD_D1[rem * 10 + b - 48];
      } else if (b >= 65 && b <= 90) {
        rem = MOD_D2[rem * 100 + b - 55];
      } else {
        fmt = 0;
      }
    }

    if (pos >= 4) {
      // move the first four characters to the end: fold them last
      for (let k = 0; k < 4; k++) {
        const b = first4[k];
        if (b < 58) rem = MOD_D1[rem * 10 + b - 48];
        else rem = MOD_D2[rem * 100 + b - 55];
      }
    }

    if (pos >= 2 && l0 && l1) {
      out[o++] = c0;
      out[o++] = c1;
      if (fmt === 1 && pos >= 15 && pos <= 34 && rem === 1) {
        out.set(VALID_TAIL, o);
        o += 7;
      } else {
        out.set(INVALID_TAIL, o);
        o += 9;
      }
    } else {
      out.set(XX_LINE, o);
      o += 11;
    }
  }

  return out.subarray(0, o);
}

function runFile(id) {
  const data = fs.readFileSync(IN_DIR + '/' + id + '.in');
  fs.writeFileSync(OUT_DIR + '/' + id + '.out', processBuffer(data));
}

const idArg = process.argv[2];

if (idArg) {
  let id = idArg;
  if (id.endsWith('.in')) id = id.slice(0, -3);
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
  runFile(id);
} else {
  let files = null;
  try {
    files = fs.readdirSync(IN_DIR).filter((f) => f.endsWith('.in'));
  } catch (e) {
    files = null;
  }
  if (files !== null && files.length > 0) {
    if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });
    for (let k = 0; k < files.length; k++) {
      const fn = files[k];
      const data = fs.readFileSync(IN_DIR + '/' + fn);
      fs.writeFileSync(OUT_DIR + '/' + fn.slice(0, -3) + '.out', processBuffer(data));
    }
  } else {
    const data = fs.readFileSync(0);
    const res = processBuffer(data);
    if (res.length > 0) fs.writeFileSync(1, res);
  }
}
