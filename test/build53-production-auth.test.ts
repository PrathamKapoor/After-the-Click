import test from 'node:test';
import assert from 'node:assert/strict';
import {createAuthSetup} from '../src/platform/auth.ts';

test('production readiness rejects unsafe auth configuration before opening any database',()=>{
 const base={databaseUrl:'postgres://localhost/disposable',googleClientId:'synthetic-client',googleClientSecret:'synthetic-secret',authSecret:'synthetic-development-only-0123456789',secureCookies:true,publicOrigin:'https://atc.invalid'};
 for(const change of [{authSecret:'short'},{publicOrigin:'http://localhost:4174'},{publicOrigin:'https://atc.invalid/path'},{publicOrigin:'https://name:pass@atc.invalid'},{allowTestPasswordAuth:true}]){
  const result=createAuthSetup({environment:{...base,...change}});
  assert.equal(result.available,false);
 }
});
