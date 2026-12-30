// Conventional baseline: actual independent endpoint requests, direct relational SQL readback.
// No ATC imports. No evidence mode simulation in the physical oracle.
import { cases, openFixture } from './external-validation-fixture.mjs';
import { performance } from 'node:perf_hooks';
import { writeFile } from 'node:fs/promises';
import { request } from '@playwright/test';

const results=[];
for (const testCase of cases) {
  const fixture=await openFixture(testCase);
  try {
    const start=performance.now();
    const apiContext=await request.newContext({baseURL:fixture.url});
    const http=[];
    try { for (let i=0;i<2;i++) { const res=await apiContext.post('/checkout',{data:testCase.input,timeout:5000}); http.push({status:res.status(),body:await res.json()}); } } finally { await apiContext.dispose(); }
    const httpMs=performance.now()-start;
    const sqlStart=performance.now(), scoped=fixture.readRows(), all=fixture.readAll();
    const sqlMs=performance.now()-sqlStart;
    // Conventional HTTP-only status+copy checks intentionally do not use DB.
    const httpVerdict=http.every(a=>a.status===200&&a.body.message==='Checkout completed')?'supported':'unresolved';
    // An HTTP assertion with outcome ID equality is also a fair, stronger baseline
    // for this particular target. This is not a universal durable assertion.
    const httpIdentityVerdict=httpVerdict==='unresolved'?'unresolved':http[0].body.id===http[1].body.id?'supported':'contradicted';
    const physicalVerdict=httpVerdict==='unresolved'?'unresolved':scoped.length<=1?'supported':'contradicted';
    // Equivalent information availability for a conventional SQL assertion.
    const sqlVerdict=testCase.evidence==='full'?physicalVerdict:'unresolved';
    results.push({id:testCase.id, setupMs:fixture.setupMs,httpMs,sqlMs,http,scopedCount:scoped.length,allCount:all.length,httpVerdict,httpIdentityVerdict,physicalVerdict,sqlVerdict});
  } finally { await fixture.cleanup(); }
}
const report={environment:{node:process.version,os:process.platform,arch:process.arch,target:'Python stdlib HTTP and relational SQLite',httpClient:'Playwright APIRequestContext'},results};
if(process.argv[2]) await writeFile(process.argv[2],JSON.stringify(report,null,2)+'\n');
else console.log(JSON.stringify(report,null,2));
