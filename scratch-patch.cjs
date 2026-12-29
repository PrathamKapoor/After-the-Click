const fs = require('fs');
let c = fs.readFileSync('fixtures/cooked-experiment.mjs', 'utf8');
c = c.replace(
  "import { computeOwner, extractOrders, attributeRecords, buildEvidence } from './attribution-filter.mjs';",
  "import { computeOwner, extractOrders, attributeRecords, buildEvidence } from './attribution-filter.ts';"
);
fs.writeFileSync('fixtures/cooked-experiment.mjs', c);
console.log('driver import updated:', c.includes('attribution-filter.ts'));
