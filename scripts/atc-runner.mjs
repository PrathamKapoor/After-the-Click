#!/usr/bin/env node
// Phase 5 · After the Click local runner.
//
// Connects to the control plane with a scoped runner credential (issued via
// the authenticated workspace API), polls for leased jobs and executes the
// manifest steps in-process with execFileSync-style argv execution:
//   - no shell interpolation (argv array only)
//   - per-step and total timeouts, output buffer caps
//   - heartbeats during execution; stop-on-cancel
//   - evidence records collected from declared collectors only
//   - cleanup of temporary directories created for a job
// The runner never receives host credentials beyond its own bearer token and
// trusted-local mode cannot guarantee filesystem/network isolation; container-required fails closed.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { verifyScript, scopedRead } from './independent-sqlite.mjs';

const controlPlane = process.env.ATC_CONTROL_PLANE;
const runnerToken = process.env.ATC_RUNNER_TOKEN;
const pollIntervalMs = Number(process.env.ATC_RUNNER_POLL_MS ?? 3000);
const runnerVersion = '1.0.0';

if (!controlPlane || !runnerToken) {
  console.error('ATC_CONTROL_PLANE and ATC_RUNNER_TOKEN are required.');
  process.exit(2);
}

const capabilities = ['node', 'exec-manifest', 'evidence-v1'];
const {probeIsolationCapabilities,runIsolatedStep}=await import('./runner-isolation.mjs');
const {scopedPostgresRead,postgresCapability}=await import('./independent-postgres.mjs');
console.log('Runner capabilities',JSON.stringify({isolation:probeIsolationCapabilities(),postgres:postgresCapability()}));
const readScoped=(config,workDir,before=false)=>config.kind==='postgres-readback-v1'?scopedPostgresRead(config):scopedRead(config,workDir,before);
const approvedScript=(config,argv)=>config.kind==='postgres-readback-v1'?typeof argv[1]==='string'&&createHash('sha256').update(readFileSync(argv[1])).digest('hex')===config.scriptSha256:verifyScript(config,argv);

async function api(path, body, method = 'POST') {
  const response = await fetch(controlPlane.replace(/\/$/, '') + path, {
    method,
    headers: { 'authorization': 'Bearer ' + runnerToken, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await response.text();
  let parsed;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  if (!response.ok) throw new Error('Runner API ' + path + ' failed: ' + response.status + ' ' + JSON.stringify(parsed).slice(0, 300));
  return parsed;
}

let cancelledJobs = new Set();

async function executeJob(job) {
  const manifest = job.manifest;
  const workDir = mkdtempSync(join(tmpdir(), 'atc-runner-'));
  const start = Date.now();
  const budget = { remainingMs: manifest.budgets?.totalTimeoutMs ?? 300000, maxBufferBytes: manifest.budgets?.maxBufferBytes ?? 8 * 1024 * 1024 };
  const evidence = [];
  try {
    for (const step of manifest.steps) {
      if (cancelledJobs.has(job.id)) return { ok: false, failure: 'cancelled before step execution', evidence };
      const readbacks = [];
      for (const declaration of step.producesEvidence ?? []) {
        if (!['sqlite','postgres'].includes(declaration.collector)) continue;
        try {
          const config = JSON.parse(declaration.uri);
          if (!approvedScript(config, step.argv)) return {ok:false,failure:'approved script digest mismatch',evidence};
          readbacks.push({declaration, config, before:readScoped(config, workDir, true),observedAtBefore:new Date().toISOString()});
        } catch (error) {
          console.error('Independent collector unavailable:', String(error.message ?? error));
          evidence.push({collector:'events',scope:declaration.scope,completeness:'unknown',sourceIdentity:manifest.revisionDigest,runId:job.id,effectId:declaration.effectId,payload:{event:'collector-unavailable',reason:'before observation unavailable'}});
        }
      }
      const began = Date.now();
      const direct = (step.producesEvidence ?? []).find(d=> d.collector === 'http');
      let outcome;
      let independentAttempts = false;
      if(manifest.isolation?.mode==='container-required'&&direct)return {ok:false,failure:'Direct HTTP does not support required container isolation; no requests sent',evidence};
      if (direct) {
        // Direct mode uses only reviewed loopback requests, not the child script.
        try {
          const config=JSON.parse(direct.uri);
          if ((config.scenario==='normal-success'?1:2)*config.timeoutMs > Math.min(step.timeoutMs ?? Infinity,budget.remainingMs)) throw new Error('approved HTTP pair exceeds execution budget');
          const {observeHttpAttempts} = await import('./independent-http.mjs');
          const payload=await observeHttpAttempts(config,{
            isCancelled:()=>cancelledJobs.has(job.id),
            observeBoundary:async()=>({observedAt:new Date().toISOString(),collectors:await Promise.all(readbacks.map(async ({config:c,before})=>{
              if(before.length!==0)throw new Error('Foreign preexisting observation');
              const rows=readScoped(c,workDir);
              return {id:c.collectorId??'sqlite',rows:rows.length,identityDigest:createHash('sha256').update(JSON.stringify(rows.map(row=>row.id).sort())).digest('hex')};
            }))})
          });
          independentAttempts=true;
          evidence.push({collector:'http',scope:direct.scope,completeness:'partial',sourceIdentity:manifest.revisionDigest,runId:job.id,effectId:direct.effectId,payload});
          outcome={ok:true};
        } catch(error) {
          console.error('Independent HTTP pair unavailable:',String(error.message ?? error));
          outcome={ok:true};
        }
      } else {
        outcome = await runIsolatedStep(step,workDir,budget,{isolation:manifest.isolation,isCancelled:()=>cancelledJobs.has(job.id)});
      }
      budget.remainingMs -= Date.now() - began;
      if (budget.remainingMs <= 0) return { ok: false, failure: 'job budget exhausted', evidence };
      if (!outcome.ok) return { ok: false, failure: outcome.failure, evidence };
      // Child stdout is application-declared telemetry, never primary readback.
      if (!direct) evidence.push({collector:'events',scope:'child output (unverified telemetry)',completeness:'partial',
        sourceIdentity:manifest.revisionDigest,runId:job.id,
        payload:{stdoutDigest:createHash('sha256').update(outcome.stdout ?? '').digest('hex')}});
      for (const {declaration,config,before,observedAtBefore} of readbacks) {
        try {
          if (!approvedScript(config, step.argv)) throw new Error('script changed during execution');
          const after = readScoped(config, workDir);
          if (before.length !== 0) throw new Error('correlation already has records before experiment');
          if (after.length === 0 && !independentAttempts) throw new Error('no independently observed durable effect; trigger execution not independently established');
          if (direct && !independentAttempts && after.length < 2) throw new Error('incomplete direct HTTP attempt pair');
          evidence.push({collector:declaration.collector,scope:declaration.scope,completeness:'full',
            sourceIdentity:manifest.revisionDigest,runId:job.id,effectId:declaration.effectId,
            payload:{table:config.table,rows:after,correlationKey:config.correlationKey,operation:config.operation,
              collectorProtocol:config.kind,scriptSha256:config.scriptSha256,beforeCount:before.length,afterCount:after.length,...(config.collectorId?{collectorId:config.collectorId}:{}),observedAtBefore,observedAtAfter:new Date().toISOString()}});
        } catch(error) {
          console.error('Independent readback unavailable:',String(error.message ?? error));
          evidence.push({collector:'events',scope:declaration.scope,completeness:'unknown',sourceIdentity:manifest.revisionDigest,runId:job.id,effectId:declaration.effectId,payload:{event:'collector-unavailable',reason:'after observation unavailable'}});
        }
      }
    }
    return { ok: true, result: { revisionDigest: manifest.revisionDigest, scenario: manifest.scenario, steps: manifest.steps.length, completedAt: new Date().toISOString() }, evidence };
  } finally {
    try { rmSync(workDir, { recursive: true, force: true }); } catch { /* cleanup is best-effort */ }
  }
}

console.log('atc-runner v' + runnerVersion + ' polling ' + controlPlane);
while (true) {
  try {
    const payload = await api('/api/runner/poll', {});
    const lease = payload?.lease;
    if (!lease) {
      await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
      continue;
    }
    console.log('leased job', lease.id, 'kind', lease.kind);
    // Heartbeat loop keeps the lease alive and observes cancellation.
    const heartbeat = setInterval(async () => {
      try {
        const status = await api('/api/runner/poll', { progress: { jobId: lease.id, leaseId: lease.leaseId } });
        if (status?.status === 'cancelled' || status?.status === 'stale' || status?.status === 'complete') cancelledJobs.add(lease.id);
      } catch { cancelledJobs.add(lease.id); }
    }, 15000);
    let outcome;
    try {
      outcome = await executeJob(lease);
    } catch (error) {
      outcome = { ok: false, failure: 'runner error: ' + (error instanceof Error ? error.message : String(error)), evidence: [] };
    } finally {
      clearInterval(heartbeat);
    }
    await api('/api/runner/jobs/' + lease.id + '/complete', { ...outcome, leaseId:lease.leaseId });
    cancelledJobs.delete(lease.id);
    console.log('job', lease.id, outcome.ok ? 'complete' : 'failed: ' + (outcome.failure ?? ''));
  } catch (error) {
    console.error(String(error instanceof Error ? error.message : error));
    await new Promise(resolve => setTimeout(resolve, pollIntervalMs * 2));
  }
}
