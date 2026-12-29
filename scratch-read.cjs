const fs = require('fs');
const c = fs.readFileSync('C:/Projects/after-ze-clike/cooked-clone/src/lib/pickup-store.ts', 'utf8');
const r = c.indexOf('const key = owner + ":" + request;');
console.log(c.slice(r, r + 900));
