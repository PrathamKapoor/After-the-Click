const fs = require('fs');
let c = fs.readFileSync('src/platform/workspace-http.ts', 'utf8');
const marker = '// Phase 6 · evidence for a job';
const first = c.indexOf(marker);
const second = c.indexOf(marker, first + 1);
if (second === -1) { console.log('no duplicate'); process.exit(0); }
// Find the end of the duplicate block: the '    }\n' after withdrawEvidence.
const withdrawIdx = c.indexOf('withdrawEvidence', second);
const blockEnd = c.indexOf('    }', withdrawIdx) + '    }'.length;
// Also swallow a trailing newline.
let cut = blockEnd;
if (c[cut] === '\r' && c[cut + 1] === '\n') cut += 2; else if (c[cut] === '\n') cut += 1;
c = c.slice(0, second) + c.slice(cut);
fs.writeFileSync('src/platform/workspace-http.ts', c);
console.log('removed duplicate block');
