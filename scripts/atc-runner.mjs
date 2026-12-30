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
// never writes outside its declared work directory.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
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

async function runStep(step, workDir, budget, jobId) {
  return await new Promise(resolve => {
    let settled = false;
    let cancelTimer;
    const finish = outcome => { if (!settled) { settled = true; clearInterval(cancelTimer); resolve(outcome); } };
    const timeoutMs = Math.min(step.timeoutMs ?? 120000, budget.remainingMs);
    // Build 22 · least-privilege execution environment: the manifest process
    // receives only an explicit allowlist plus runner-scoped variables — never
    // the runner's own credentials, platform tokens or host secrets.
    const allowlist = (process.env.RUNNER_ENVIRONMENT_ALLOWLIST ?? 'PATH,SYSTEMROOT,SYSTEMDRIVE,COMSPEC,TEMP,TMP,APPDATA,LOCALAPPDATA,NODE_OPTIONS')
      .split(',').map(name => name.trim()).filter(Boolean);
    const sanitizedEnv = {};
    for (const name of allowlist) {
      if (process.env[name] !== undefined && !/TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL/i.test(name)) sanitizedEnv[name] = process.env[name];
    }
    sanitizedEnv.ATC_RUNNER = '1';
    sanitizedEnv.ATC_WORK_DIR = workDir;
    const child = spawn(step.argv[0], step.argv.slice(1), {
      cwd: workDir,
      env: sanitizedEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    const cap = step.maxBufferBytes ?? budget.maxBufferBytes;
    child.stdout.on('data', chunk => { if (stdout.length < cap) stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { if (stderr.length < cap) stderr += chunk.toString('utf8'); });
    cancelTimer = setInterval(()=>{ if(cancelledJobs.has(jobId)){child.kill('SIGKILL');finish({ok:false,failure:'runner lease lost or cancelled'});} },100);
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ ok: false, failure: 'step timeout after ' + timeoutMs + ' ms' }); }, timeoutMs);
    child.on('error', error => { clearTimeout(timer); finish({ ok: false, failure: 'spawn failed: ' + error.message }); });
    child.on('exit', code => {
      clearTimeout(timer);
      if (settled) return;
      const ok = code === 0;
      finish({
        ok,
        failure: ok ? undefined : 'step exited with code ' + code + (stderr ? ': ' + stderr.slice(0, 500) : ''),
        stdout: stdout.slice(0, 8192),
        stderr: stderr.slice(0, 8192)
      });
    });
  });
}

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
        if (declaration.collector !== 'sqlite') continue;
        try {
          const config = JSON.parse(declaration.uri);
          if (!verifyScript(config, step.argv)) return {ok:false,failure:'approved script digest mismatch',evidence};
          readbacks.push({declaration, config, before:scopedRead(config, workDir, true)});
        } catch (error) {
          console.error('Independent collector unavailable:', String(error.message ?? error));
        }
      }
      const began = Date.now();
      const direct = (step.producesEvidence ?? []).find(d=> d.collector === 'http');
      let outcome;
      let independentAttempts = false;
      if (direct) {
        // Direct mode uses only reviewed loopback requests, not the child script.
        try {
          const config=JSON.parse(direct.uri);
          if (2*config.timeoutMs > Math.min(step.timeoutMs ?? Infinity,budget.remainingMs)) throw new Error('approved HTTP pair exceeds execution budget');
          const {observeHttpAttempts} = await import('./independent-http.mjs');
          const payload=await observeHttpAttempts(config);
          independentAttempts=true;
          evidence.push({collector:'http',scope:direct.scope,completeness:'partial',sourceIdentity:manifest.revisionDigest,runId:job.id,effectId:direct.effectId,payload});
          outcome={ok:true};
        } catch(error) {
          console.error('Independent HTTP pair unavailable:',String(error.message ?? error));
          outcome={ok:true};
        }
      } else {
        outcome = await runStep(step, workDir, budget,job.id);
      }
      budget.remainingMs -= Date.now() - began;
      if (budget.remainingMs <= 0) return { ok: false, failure: 'job budget exhausted', evidence };
      if (!outcome.ok) return { ok: false, failure: outcome.failure, evidence };
      // Child stdout is application-declared telemetry, never primary readback.
      if (!direct) evidence.push({collector:'events',scope:'child output (unverified telemetry)',completeness:'partial',
        sourceIdentity:manifest.revisionDigest,runId:job.id,
        payload:{stdoutDigest:createHash('sha256').update(outcome.stdout ?? '').digest('hex')}});
      for (const {declaration,config,before} of readbacks) {
        try {
          if (!verifyScript(config, step.argv)) throw new Error('script changed during execution');
          const after = scopedRead(config, workDir);
          if (before.length !== 0) throw new Error('correlation already has records before experiment');
          if (after.length === 0 && !independentAttempts) throw new Error('no independently observed durable effect; trigger execution not independently established');
          if (direct && !independentAttempts && after.length < 2) throw new Error('incomplete direct HTTP attempt pair');
          evidence.push({collector:'sqlite',scope:declaration.scope,completeness:'full',
            sourceIdentity:manifest.revisionDigest,runId:job.id,effectId:declaration.effectId,
            payload:{table:config.table,rows:after,correlationKey:config.correlationKey,operation:config.operation,
              collectorProtocol:config.kind,scriptSha256:config.scriptSha256,beforeCount:before.length,afterCount:after.length}});
        } catch(error) {
          console.error('Independent readback unavailable:',String(error.message ?? error));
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
