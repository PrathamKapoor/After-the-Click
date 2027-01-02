import { matchRuns, alignEvents, firstDivergence } from './alignment.js';
import { html as escape, clauseMarkup, buildGraph, outcomeRows } from './replay.js';

const $ = id => document.getElementById(id);
const uuid = () => crypto.randomUUID();
const state = { workflow: 'workshop', claim: null, result: null, intent: null, step: 0, timer: null, zoom: 1, epoch: 0, online: typeof navigator !== 'undefined' && navigator.onLine, loading: false };
const scheduleLabels = { saved: 'Saved, response lost', closed: 'Stopped before writes', late_save: 'Pending, then writes', late_stop: 'Pending, then stops' };
const roleNames = { engineer: 'Engineer', support: 'Support', reviewer: 'Support reviewer', student: 'Student' };
const accountHints = {
  engineer: 'Engineer · Compare releases, inspect source and run the Cooked pickup experiment.',
  support: 'Support · Read individual cases and run an autonomous, costed investigation.',
  reviewer: 'Support reviewer · Investigate cases and approve replacement wording.',
  student: 'Student · See only the plain-language status for your own timeout.',
  'student-2': 'Second student · A fresh account with no cases to check account isolation.'
};
function updateAccountHint() {
  const hint = $('account-hint');
  const select = $('account');
  if (hint && select) hint.textContent = accountHints[select.value] ?? '';
}
function workspaceNav(current) {
  const engineer = state.role === 'engineer' && state.mode !== 'judge';
  return `<nav class="workspace-nav" aria-label="Workspace sections">
    <button type="button" data-nav="compare"${current === 'compare' ? ' aria-current="page"' : ''}>Release comparison</button>
    <button type="button" data-nav="cases"${current === 'cases' ? ' aria-current="page"' : ''}>Individual cases</button>
    ${engineer ? `<button type="button" data-nav="source"${current === 'source' ? ' aria-current="page"' : ''}>Source analysis</button>
    <button type="button" data-nav="cooked"${current === 'cooked' ? ' aria-current="page"' : ''}>Cooked</button>` : ''}
    <button type="button" id="guidance-nav">Guidance</button>
  </nav>`;
}
function viewHeader(current, title, eyebrow, options = {}) {
  const { nav = true, guided = true } = options;
  const demoOn = Boolean(demo) && current === 'compare';
  return `<header class="view-head area-head">
    <div class="view-title"><p class="eyebrow">${eyebrow}</p><h1>${title}</h1></div>
    <div class="view-tools">${guided ? `<button type="button" id="guided" class="quiet" aria-expanded="${demoOn}"${current === 'compare' ? ' aria-controls="demo-help"' : ''}>${demoOn ? 'Exit guided demo' : 'Guided demo'}</button>` : ''}<button type="button" id="exit" class="quiet">Switch account</button></div>
    ${nav ? workspaceNav(current) : ''}
  </header>`;
}
function openGuidance() {
  const preflight = $('preflight');
  if (!preflight) return;
  preflight.open = true;
  const confirm = $('confirm');
  if (confirm) { confirm.focus(); confirm.scrollIntoView({ block: 'center' }); }
}
function bindWorkspaceChrome(current) {
  for (const button of document.querySelectorAll('[data-nav]')) {
    button.onclick = async () => {
      $('error').textContent = '';
      const target = button.dataset.nav;
      if (target === current) { window.scrollTo(0, 0); return; }
      try {
        if (target === 'compare') { stop(); render(); window.scrollTo(0, 0); }
        else if (target === 'cases') await showCases();
        else if (target === 'source') showAnalysis();
        else if (target === 'cooked') await showCooked();
      } catch (error) { $('error').textContent = error.message; }
    };
  }
  const exit = $('exit');
  if (exit) exit.onclick = async () => {
    $('error').textContent = '';
    try { await request('/logout', {}); clear(); }
    catch (error) { $('error').textContent = error.message; }
  };
  const guided = $('guided');
  if (guided) guided.onclick = () => {
    if (current === 'compare') {
      demo = demo ? null : { step: 0, paused: false };
      paintDemo();
      return;
    }
    stop();
    if (!demo) demo = { step: 0, paused: false };
    render();
    window.scrollTo(0, 0);
  };
  const guidance = $('guidance-nav');
  if (guidance) guidance.onclick = () => {
    if (current === 'compare') openGuidance();
    else { stop(); render(); openGuidance(); }
  };
}
const demoSteps = [
  ['Register', 'Try to reserve a seat in the workshop. This scenario deliberately loses the first reply.'],
  ['Try Again', 'The portal timed out. Retry with the original request key in this controlled replay.'],
  ['Confirm interpretation', 'The portal reports success. Confirm which promises the guide makes.'],
  ['Run comparison', 'Replay the same interruption in both releases and read the two ledgers.'],
  ['Inspect divergence', 'Jump to the first differing event and compare the booking and job rows.'],
  ['Review next steps', 'Read the replacement recommendation and see how support handles a still-pending registration.']
];
let demo = null;
function paintDemo() {
  const panel = $('demo-help');
  if (!panel) return;
  panel.hidden = !demo;
  $('guided').textContent = demo ? 'Exit guided demo' : 'Guided demo';
  $('guided').setAttribute('aria-expanded', String(Boolean(demo)));
  if (!demo) return;
  const [title,copy] = demoSteps[demo.step];
  panel.innerHTML = '<div class="demo-top"><p class="guide-caption">Guided demo · Step ' + (demo.step+1) + ' of ' + demoSteps.length +
    '</p><progress class="demo-progress" value="' + (demo.step+1) + '" max="' + demoSteps.length + '" aria-label="Guided demo progress">' + (demo.step+1) + ' of ' + demoSteps.length + '</progress></div>' +
    '<h2>' + title + '</h2><p class="demo-copy" role="status">' + (demo.paused ? 'Guide paused. ' : '') + copy +
    '</p><div class="actions demo-actions"><button id="demo-pause">' + (demo.paused ? 'Resume guide' : 'Pause guide') +
    '</button><button id="demo-back">Back</button><button id="demo-skip">Skip step</button><button id="demo-restart">Restart guide</button>' +
    (demo.step === 5 && state.role === 'engineer' ? '<button id="demo-delayed">Show delayed case</button>' : '') +
    '</div><div id="demo-case" class="demo-case" role="status"></div>';
  const guided = $('guided');
  if (guided) { guided.textContent = 'Exit guided demo'; guided.setAttribute('aria-expanded', 'true'); }
  $('demo-pause').onclick = () => { demo.paused = !demo.paused; paintDemo(); $('demo-pause').focus(); };
  $('demo-skip').onclick = () => { demo.step = (demo.step + 1) % demoSteps.length; paintDemo(); $('demo-skip').focus(); };
  $('demo-back').onclick = () => { demo.step = Math.max(0,demo.step-1); paintDemo(); $('demo-back').focus(); };
  $('demo-restart').onclick = () => { demo = { step: 0, paused: false }; paintDemo(); $('demo-restart').focus(); };
  if ($('demo-delayed')) action('demo-delayed',async () => {
    const panel = $('demo-case');
    const current = await request('/training-case',{});
    if (!panel.isConnected) return;
    panel.textContent = current.advice + ' Possible confirmation job totals after one successful retry: ' +
      current.alternatives.join(' or ') + '. ' + current.plan.reason + '.';
  });
}
function advanceDemo(completed) {
  if (demo && !demo.paused && demo.step === completed && completed < demoSteps.length-1) {
    demo.step++;
    paintDemo();
  }
}
async function request(path, data, allowed = []) {
  const response = await fetch(path, data === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data)
  });
  const output = await response.json();
  if (!response.ok && !allowed.includes(response.status)) throw new Error(output.error);
  return output;
}
function action(id, fn) {
  $(id).onclick = async () => {
    $('error').textContent = '';
    const button = $(id);
    button.disabled = true;
    try { await fn(); } catch (error) { if (button.isConnected) $('error').textContent = error.message; }
    finally { button.disabled = id === 'run' ? !state.claim : false; }
  };
}
function render() {
  state.resizeObserver?.disconnect();
  const previous = state.view === 'compare' ? null : state.selection;
  state.view = 'compare';
  $('workspace').classList.remove('result-ready');
  const manifests = state.data.manifests.filter(m => m.workflow === state.workflow);
  const guide = state.data.guides[state.workflow === 'workshop' ? 0 : 1];
  const options = manifests.map(m => '<option>' + m.build + '</option>').join('');
  const verb = manifests[0].action;
  $('workspace').innerHTML = `
  ${viewHeader('compare', 'Release comparison', `Release workspace · ${roleNames[state.role] ?? 'Reviewer'}`)}
  <section id="demo-help" class="guide-rail" aria-label="Guided demonstration" hidden></section>
  <section class="workflow-strip" aria-label="Comparison setup">
    <div class="deck-fields">
      <label>Workflow<select id="workflow"><option value="workshop">Workshop registration</option><option value="equipment">Equipment reservation</option></select></label>
      <label>Baseline<select id="baseline">${options}</select></label>
      <label>Candidate<select id="candidate">${options}</select></label>
      <label>Schedule coverage<select id="coverage"><option value="saved">Saved, response lost</option><option value="all">All four · three repeats</option></select></label>
    </div>
    <div class="actions deck-actions"><button class="primary" id="run" disabled>Run comparison</button><button id="rerun" hidden>Clean rerun</button></div>
  </section>
  <p id="run-status" class="muted result-status" role="status">Confirm the interpretation before running.</p>
  <details id="preflight" class="preflight" open><summary>Portal and guidance setup</summary>
  <div class="grid preflight-content">
    <section class="panel portal step-card">
      <div class="card-heading"><p class="eyebrow"><span>01</span> Reproduce the timeout</p><h2>${state.workflow === 'workshop' ? 'Student workshop' : 'Equipment desk'}</h2></div>
      <p>Try the request, then follow the retry with the same request key.</p>
      <div class="actions portal-actions"><button id="register">${verb}</button><button id="retry" class="key-button" hidden><span aria-hidden="true">↵</span> Try Again</button></div>
      <p id="portal-status" class="status" role="status"></p>
      <div class="paired portal-pair" id="portal-pair" hidden></div>
      <details class="manifest-details" ${state.mode === 'judge' ? 'hidden' : ''}><summary>Validate a manifest pair</summary><label for="manifest-input">JSON request body</label>
      <textarea id="manifest-input" rows="4" maxlength="64000"></textarea><div class="actions">
      <button id="manifest-example">Load bundled example</button><button id="manifest-submit">Validate manifests</button></div><p id="import-status" role="status"></p></details>
    </section>
    <section class="panel guide-card step-card">
      <div class="card-heading"><p class="eyebrow"><span>02</span> Confirm the promise</p><p class="guide-caption">${guide.guide} · Revision ${guide.revision} · Student audience</p><h2>Support guidance</h2></div>
      <blockquote id="quote"></blockquote><p class="muted constraints">${guide.constraints}. One retry within 60 seconds. Evaluate after both attempts settle.</p>
      <fieldset><legend>Promises to evaluate</legend>${guide.clauses.map(c => '<label><input type="checkbox" value="' + c.effect + '" checked> <span>' + c.text + '</span></label>').join('')}</fieldset>
      <div class="claim-actions"><button id="confirm">Confirm interpretation</button><p id="confirmation" class="muted" role="status">Awaiting reviewer confirmation.</p></div>
      <details class="history"><summary>Confirmed claim history</summary><div id="claim-history" class="spaced"></div><button id="load-claims">Refresh history</button></details>
    </section>
  </div></details>
  <section class="panel result-panel" id="result">
    <div class="empty-evidence"><span class="empty-mark" aria-hidden="true">⇄</span><div><h2>Comparison evidence</h2><p class="muted">Run a comparison to inspect the final ledger and replay both attempts.</p></div></div>
  </section>`;
  const portalStatus = $('portal-status');
  state.intent = null;
  $('workflow').value = state.workflow;
  $('candidate').selectedIndex = 1;
  bindWorkspaceChrome('compare');
  if (previous) {
    $('baseline').value = previous.baseline;
    $('candidate').value = previous.candidate;
    $('coverage').value = previous.coverage;
    if (state.claim) {
      $('run').disabled = false;
      $('confirmation').textContent = 'Confirmed by ' + state.claim.reviewer;
      $('run-status').textContent = 'Ready to compare these revisions.';
      for (const input of $('workspace').querySelectorAll('input[type=checkbox]')) {
        input.checked = state.claim.clauses.some(clause=>clause.effect===input.value);
      }
    }
  }
  $('quote').textContent = guide.text;
  $('workflow').onchange = () => { invalidatePortal(); stop(); state.workflow = $('workflow').value; state.claim = null; state.result = null; state.selection = null; state.selectedRun = null; render(); };
  // Every result belongs to the exact controls and view that launched it.
  // Increment before any new request, and before every change that can supersede a pending request.
  const panel = $('result');
  let compareGeneration = 0;
  let portalGeneration = 0;
  const invalidatePortal = () => {
    ++portalGeneration;
    state.intent = null;
    portalStatus.textContent = 'Release selection changed. Start a new portal request.';
    $('retry').hidden = true;
    $('portal-pair').hidden = true;
    $('portal-pair').replaceChildren();
  };
  const current = generation => compareGeneration === generation && panel.isConnected && state.view === 'compare';
  const staleReview = () => {
    ++compareGeneration;
    stop();
    state.resizeObserver?.disconnect();
    state.result = null; state.selection = null; state.selectedRun = null;
    $('rerun').hidden = true;
    $('workspace').classList.remove('result-ready');
    panel.classList.remove('finding');
    panel.innerHTML = '<div class="empty-evidence"><span class="empty-mark" aria-hidden="true">⇄</span><div><h2>Inputs changed</h2><p class="muted">Run a new comparison before interpreting evidence or approving wording.</p></div></div>';
    $('run-status').textContent = 'Inputs changed. Run a new comparison.';
  };
  const invalidate = () => {
    state.claim = null; $('run').disabled = true; $('confirmation').textContent = 'Interpretation changed. Confirm again.';
    staleReview();
  };
  for (const checkbox of $('workspace').querySelectorAll('input[type=checkbox]')) checkbox.onchange = invalidate;
  $('coverage').onchange = invalidate;
  $('baseline').onchange = () => { invalidatePortal(); staleReview(); };
  $('candidate').onchange = () => { invalidatePortal(); staleReview(); };
  $('manifest-example').onclick = () => {
    const pair = [$('baseline').value,$('candidate').value].map(build => manifests.find(item => item.build === build));
    $('manifest-input').value = JSON.stringify({ manifests: pair },null,2);
  };
  action('manifest-submit', async () => {
    $('import-status').textContent = '';
    try {
      let data;
      try { data = JSON.parse($('manifest-input').value); } catch { throw new Error('Enter a valid JSON object.'); }
      const imported = await request('/imports',data);
      $('baseline').value = imported.manifests[0].build;
      $('candidate').value = imported.manifests[1].build;
      invalidatePortal();
      staleReview();
      $('import-status').textContent = 'Validated ' + imported.manifests.map(m => m.revision).join(' and ') + '.';
    } catch (error) { $('import-status').textContent = error.message; }
  });
  action('load-claims', async () => {
    const result = await request('/claims');
    const matching = result.claims.filter(item => item.workflow === state.workflow);
    $('claim-history').innerHTML = matching.length ? '<ul>' + matching.map(item => '<li>Revision ' + item.revision + ' · ' +
      escape(item.reviewer) + ' · ' + item.clauses.map(clause => escape(clause.text)).join(', ') + ' · ' +
      item.requiredSchedules.map(s => escape(scheduleLabels[s])).join(', ') + '</li>').join('') + '</ul>' : 'No confirmed claim revisions.';
  });
  paintDemo();
  action('register', async () => {
    const generation = ++portalGeneration;
    const selection = { workflow: state.workflow, baseline: $('baseline').value, candidate: $('candidate').value };
    const currentPortal = () => portalGeneration === generation && portalStatus.isConnected && state.view === 'compare' &&
      state.workflow === selection.workflow && $('baseline').value === selection.baseline && $('candidate').value === selection.candidate;
    portalStatus.textContent = 'Registering…';
    try {
      const builds = [selection.baseline,selection.candidate];
      const intent = await Promise.all(builds.map(async build=>({ build,
        id:(await request('/portal',{build,schedule:'saved'})).id,data:{key:uuid(),payload:selection.workflow}
      })));
      if (!currentPortal()) return;
      const results = await Promise.all(intent.map(run=>request('/register/'+run.id,run.data,[504])));
      if (!currentPortal()) return;
      state.intent = intent;
      portalStatus.textContent = results[1].screen;
      $('retry').hidden = false;
      advanceDemo(0);
    } catch (error) { if (currentPortal()) throw error; }
  });
  action('retry', async () => {
    const generation = ++portalGeneration;
    const intent = state.intent;
    if (!intent) return;
    const selection = { workflow: state.workflow, baseline: $('baseline').value, candidate: $('candidate').value };
    const currentPortal = () => portalGeneration === generation && portalStatus.isConnected && state.view === 'compare' &&
      state.workflow === selection.workflow && $('baseline').value === selection.baseline && $('candidate').value === selection.candidate;
    portalStatus.textContent = 'Retrying both releases…';
    try {
      const results = await Promise.all(intent.map(run=>request('/register/'+run.id,run.data)));
      if (!currentPortal()) return;
      portalStatus.textContent = results[1].screen; $('retry').hidden = true;
      $('portal-pair').innerHTML = results.map((result,index)=>'<p><strong>'+escape(intent[index].build)+'</strong> · '+escape(result.screen)+'</p>').join('');
      $('portal-pair').hidden = false;
      advanceDemo(1);
    } catch (error) { if (currentPortal()) throw error; }
  });
  action('confirm', async () => {
    const effects = [...$('workspace').querySelectorAll('input:checked')].map(input => input.value);
    const selected = $('coverage').value === 'all' ? Object.keys(scheduleLabels) : ['saved'];
    const generation = compareGeneration;
    const confirmed = await request('/claims/confirm', { workflow: state.workflow, effects, text: guide.text, revision: guide.revision, schedules: selected });
    if (!current(generation)) return;
    state.claim = confirmed;
    $('confirmation').textContent = 'Confirmed by ' + state.claim.reviewer;
    $('run-status').textContent = 'Ready to compare these revisions.';
    $('run').disabled = false;
    advanceDemo(2);
  });
  const show = async (submitted, generation, selection, rerun = false) => {
    const epoch = state.epoch;
    if (!current(generation)) return;
    let result;
    do {
      result = await request('/comparisons/' + submitted.id);
      if (epoch !== state.epoch || !current(generation) || !$('run-status')) return;
      if (result.status === 'running') {
        $('run-status').textContent = 'Running · ' + result.progress.completed + '/' + result.progress.expected + ' executions';
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    } while (result.status === 'running');
    state.result = result;
    $('rerun').hidden = false;
    if (result.status === 'incomplete') {
      $('run-status').textContent = 'Interrupted. Start a clean rerun to collect new evidence.';
      $('result').innerHTML = '<h2>Comparison interrupted</h2><p>Authoritative comparison evidence is incomplete.</p>';
      return;
    }
    $('run-status').textContent = rerun ? 'Fresh storage used for rerun' : 'Comparison complete';
    state.selection = selection;
    showResult(guide);
    window.scrollTo(0,0);
    advanceDemo(3);
  };
  const controls = () => ({baseline:$('baseline').value,candidate:$('candidate').value,coverage:$('coverage').value});
  action('run', async () => {
    staleReview();
    const generation = compareGeneration, selection = controls();
    $('run-status').textContent = 'Running comparison…';
    const all = selection.coverage === 'all';
    try {
      const submitted = await request('/comparisons', { key: uuid(), claim: state.claim.id, baseline: selection.baseline, candidate: selection.candidate,
        schedules: all ? Object.keys(scheduleLabels) : ['saved'], repeats: all ? 3 : 1 });
      await show(submitted, generation, selection);
    } catch (error) { if (current(generation)) { $('run-status').textContent = 'Comparison could not finish.'; throw error; } }
  });
  action('rerun', async () => {
    const id = state.result?.id, selection = state.selection;
    if (!id || !selection) return;
    staleReview();
    const generation = compareGeneration;
    $('run-status').textContent = 'Running comparison…';
    await show(await request('/comparisons/' + id + '/rerun', { key: uuid() }), generation, selection, true);
  });
  if (previous && state.result?.status === 'complete') {
    $('rerun').hidden = false;
    $('run-status').textContent = 'Comparison complete';
    showResult(guide,state.selectedRun);
  }
}
function stop() { clearInterval(state.timer); state.timer = null; }
function showResult(guide, selectedRun) {
  stop();
  state.resizeObserver?.disconnect();
  const { baseline, candidate, finding, id, evidenceIntegrity, historicalFinding } = state.result;
  if (evidenceIntegrity?.currentVerifiable === false) {
    const result = $('result');
    $('workspace').classList.add('result-ready');
    result.classList.remove('finding');
    result.innerHTML = '<section class="panel integrity-warning" role="status"><p class="eyebrow">Evidence integrity</p><h2>Historical comparison · not currently verifiable</h2><p>'+escape(evidenceIntegrity.reason ?? 'Required original evidence is unavailable or changed.')+'</p><p>Recorded finding: '+escape(historicalFinding ?? 'Unknown')+' · Current finding: Unresolved comparison</p><p class="muted">New wording approval is unavailable. Run a clean comparison to collect fresh evidence.</p><a class="button" href="/comparisons/'+escape(id)+'/export?historical=1" download="historical-comparison.json">Export historical snapshot</a></section>';
    return;
  }
  const failed = candidate.clauses.filter(clause=>clause.status==='Refuted');
  const matches = matchRuns(baseline.runs,candidate.runs);
  const witnessIds = new Set(failed.flatMap(clause=>clause.witnesses));
  const match = matches.find(pair=>pair.right?.id===selectedRun) ??
    matches.find(pair=>witnessIds.has(pair.right?.id)) ?? matches[0];
  const left = match?.left, right = match?.right;
  state.selectedRun = right?.id ?? null;
  const manifest = state.data.manifests.find(item=>item.build===candidate.build);
  const rowFailures = new Set(failed.filter(clause=>clause.witnesses.includes(right?.id)).map(clause=>clause.effect));
  const rows = alignEvents(left?.trace ?? [],right?.trace ?? []);
  const structural = rows.findIndex(row=>['instrumentation','unmatched','ambiguous'].includes(row.kind));
  const divergence = firstDivergence(rows);
  const decisive = rowFailures.size ? firstDivergence(rows,{effects:[...rowFailures]}) : undefined;
  const replayLength = Math.max(1,rows.length);
  state.step = replayLength-1;
  const workshopJobs = manifest.workflow==='workshop' && [...rowFailures].includes('job') && right?.counts.booking===1 && right?.counts.job===2;
  const headline = workshopJobs ? 'One booking. Two jobs queued.' : rowFailures.size ? 'The candidate contradicted this promise.' : 'Observed outcome';
  const effects = outcomeRows(manifest,left,right,rowFailures);
  const result = $('result');
  $('workspace').classList.add('result-ready');
  result.classList.toggle('finding',failed.length>0);
  result.dataset.mobile = 'summary';
  $('preflight').open = false;
  const deliveryNote = state.workflow === 'equipment' ? 'Pickup task completion unknown' : 'Email delivery unknown';
  const applicabilityLabel = value => ({applicable:'Applicable', 'not-applicable':'Not applicable',
    'applicability-unresolved':'Applicability unresolved'})[value] ?? 'Applicability reporting metadata unknown';
  const coverageMarkup = (side,label) => `<section class="applicability-side"><h4>${escape(label)}</h4>${(side?.clauses ?? []).map(clause=>{
    const coverage=clause.coverage;
    return `<p><strong>${escape(clause.text ?? clause.id ?? 'Obligation')}</strong><br>${coverage ?
      `${coverage.applicable ?? 0} applicable · ${coverage.notApplicable ?? 0} not applicable · ${coverage.applicabilityUnresolved ?? 0} applicability unresolved` :
      'Applicability reporting metadata unknown (saved before this field was recorded).'}</p>`;
  }).join('') || '<p class="muted">No obligation coverage is available.</p>'}</section>`;
  const diagnosticRows = [baseline,candidate].flatMap(side=>(side.diagnostics ?? []).map(item=>({side:side.build,...item,id:item.id ?? item.effect ?? 'Obligation'})));
  const diagnosticsMarkup = diagnosticRows.map(item=>`<li><strong>${escape(item.side)} · ${escape(item.id)}</strong> · ${escape(item.scenario)} #${escape(String(item.repetition))}: ${escape(applicabilityLabel(item.applicability))}${item.reason ? ' · '+escape(item.reason) : ''}${item.excludedObservations?.length ? '<ul>'+item.excludedObservations.map(exclusion=>'<li>Row '+(Number(exclusion.index)+1)+': '+escape(exclusion.code)+(exclusion.field ? ' · '+escape(exclusion.field) : '')+' · '+escape(exclusion.message ?? '')+'</li>').join('')+'</ul>' : ''}</li>`).join('');
  const evidenceDiagnostics = (state.result.evidenceDiagnostics ?? []).map(item=>`<li>${escape(item.code)}${item.field ? ' · '+escape(item.field) : ''}${item.effect ? ' · '+escape(item.effect) : ''}: ${escape(item.message ?? 'Evidence could not be used')}${item.mayContinue===true ? ' · independent evidence may continue' : item.mayContinue===false ? ' · evaluation blocked' : ''}${item.affectsCompleteness ? ' · affects completeness' : ''}</li>`).join('');
  result.innerHTML = `<div class="result-head">
      <div class="result-title"><p class="eyebrow">Comparison finding</p><h2>${escape(finding)}</h2></div>
      <p class="result-meta">${escape(scheduleLabels[right?.schedule] ?? scheduleLabels[left?.schedule] ?? 'Unknown case')} · ${escape(baseline.revision)} / ${escape(candidate.revision)}</p>
    </div>
    <div class="guidance-strip">
      <div class="strip-head"><p class="guide-caption">${escape(guide.guide)} · Revision ${guide.revision} · Original guidance</p>
      <span class="tag ${failed.length ? 'warn' : 'ok'}">${failed.length ? 'Contradicted phrase marked' : 'Supported in tested cases'}</span></div>
      <blockquote>${clauseMarkup(guide,failed)}</blockquote>
    </div>
    ${state.result.transitions?.length ? '<section class="obligation-changes" aria-labelledby="obligation-changes-title"><h3 id="obligation-changes-title">Obligation changes</h3><ul>'+state.result.transitions.map(change=>'<li>'+escape(change.id ?? change.effect ?? 'Obligation')+': '+escape(change.transition)+'</li>').join('')+'</ul></section>' : ''}
    ${match?.status !== 'matched' ? '<p class="evidence-status pairing-note">Pairing '+escape(match?.status ?? 'unavailable')+'. Unknown sides remain unresolved.</p>' : ''}
    <div class="mobile-tabs" aria-label="Result view"><button type="button" data-mobile-tab="summary" aria-pressed="true">Summary</button><button type="button" data-mobile-tab="replay" aria-pressed="false">Replay</button><button type="button" data-mobile-tab="evidence" aria-pressed="false">Evidence</button></div>
    <div class="outcome-layout">
    <section class="trace-area" aria-label="Execution replay">
      <div class="map-view" id="map-view" tabindex="0" aria-label="Paired execution route"><div id="graph" class="replay-graph"></div></div>
      <div class="replay-caption"><p class="replay-note">Solid paths and labelled nodes show observations. Unknown means no observation at this step.</p>
      ${structural>=0 ? '<p class="replay-note">First structural gap · Step '+(structural+1)+'. The claim finding uses ledger evidence.</p>' : ''}</div>
      <p class="timeline-output" id="step" role="status"></p>
      <div class="replay-tools">
        <div class="transport"><button id="play">Play</button><button id="pause">Pause</button>
        <button id="prev" aria-label="Previous step">←</button><button id="next" aria-label="Next step">→</button></div>
        <label class="timeline"><span class="sr-only">Execution step</span><input id="scrub" type="range" min="1" max="${replayLength}" value="${replayLength}"></label>
        <label class="speed">Speed<select id="speed"><option value="1">1×</option><option value="2">2×</option><option value="0.5">0.5×</option></select></label>
      </div>
      <div class="replay-tools secondary-tools">
        ${decisive !== undefined || divergence !== undefined ? '<button id="jump" class="jump">Jump to divergence</button>' : ''}
        <button id="outcome">Show outcome</button><button id="restart">Restart</button>
        <details class="graph-controls"><summary>View controls</summary><div class="extra-controls"><button id="minus">Zoom out</button><button id="plus">Zoom in</button><button id="fit">Fit to view</button><button id="pan-left">Pan left</button><button id="pan-right">Pan right</button></div></details>
      </div>
      <details class="event-list"><summary>Paired event timeline</summary>
        <div class="actions spaced"><label class="check-inline"><input type="checkbox" id="diff-only"> Only differences</label><span id="hidden-events" class="muted"></span></div>
        <div id="trace" class="trace-viewport" tabindex="0" aria-label="Paired execution logs"></div>
      </details>
    </section>
    <section class="summary-area" aria-label="Matched outcome">
      <div class="summary-head"><p class="guide-caption">Settled outcome</p><h3>${escape(headline)}</h3></div>
      <div class="table-wrap"><table class="effect-table"><thead><tr><th scope="col">Effect</th><th scope="col">${escape(baseline.build)}</th><th scope="col">${escape(candidate.build)}</th></tr></thead>
      <tbody>${effects.map(([name,a,b,fail])=>'<tr'+(fail?' class="failed"':'')+'><th scope="row">'+escape(name)+'</th><td>'+escape(a)+'</td><td>'+escape(b)+'</td></tr>').join('')}</tbody></table></div>
      <p class="delivery-note"><span class="uncertain-dot" aria-hidden="true"></span>${deliveryNote}</p>
      ${rowFailures.size ? '<button id="open-witness" class="witness-button">Open witness <span aria-hidden="true">↗</span></button>' : ''}
    </section></div>
    <details class="applicability-summary"><summary>Applicability and diagnostic summary</summary>
      <p class="muted">Applicability is reported separately from the evidence result. Missing metadata means the saved record predates applicability reporting.</p>
      <div class="applicability-grid">${coverageMarkup(baseline,baseline.build)}${coverageMarkup(candidate,candidate.build)}</div>
      ${diagnosticRows.length ? '<h4>Case applicability and exclusions</h4><ul>'+diagnosticsMarkup+'</ul>' : '<p class="muted">Per case reporting metadata unknown for this saved comparison.</p>'}
      ${evidenceDiagnostics ? '<h4>Comparison evidence diagnostics</h4><ul>'+evidenceDiagnostics+'</ul>' : ''}
    </details>
    <div class="details-stack">
      <details class="detail-card"><summary>Linked records</summary><div class="paired roomy">${[left,right].map((run,i)=>'<section class="record-group"><h4>'+escape([baseline.build,candidate.build][i])+'</h4><ul>'+
        (run?.records ?? []).map((record,index)=>'<li>'+escape(record.effect[0].toUpperCase()+record.effect.slice(1))+' · attempt '+record.attempt+' · row '+String(index+1).padStart(2,'0')+'</li>').join('')+'</ul></section>').join('')}</div></details>
      <details class="detail-card"><summary>Run and claim coverage</summary><label>Matched run<select id="view-run">${matches.map(pair=>'<option value="'+escape(pair.right?.id ?? '')+'"'+(pair===match?' selected':'')+'>'+
        escape(scheduleLabels[(pair.right ?? pair.left)?.schedule] ?? 'Unknown')+' · Repeat '+escape((pair.right ?? pair.left)?.repetition ?? 'unknown')+' · '+escape(pair.status)+'</option>').join('')}</select></label>
      <ul>${candidate.clauses.map(clause=>'<li>'+escape(clause.text)+' · '+escape(clause.status)+' · '+clause.tested+'/'+clause.required+' authoritative runs</li>').join('')}</ul></details>
      <a class="button export-button" href="/comparisons/${escape(id)}/export" download="comparison.json">Export report</a>
      ${state.mode !== 'judge' ? `<details class="detail-card review-card"><summary>Replacement review</summary><p class="guide-caption">Existing guidance</p><blockquote>${escape(guide.text)}</blockquote>
      <label for="replacement">Proposed wording</label><textarea id="replacement" maxlength="256" rows="3"></textarea>
      <div class="actions">${state.role !== 'support' ? '<button id="approve">Approve wording</button>' : ''}<button id="review-history">Show review history</button></div>
      <p id="review-state" class="muted" role="status">Awaiting wording approval for this comparison.</p><div id="review-records"></div></details>` : ''}
    </div>
    <dialog id="inspector" class="inspector" aria-labelledby="inspector-title"><div class="inspector-head"><div><p class="guide-caption" id="inspector-context"></p><h3 id="inspector-title"></h3></div>
      <button id="close-inspector" class="icon-button" aria-label="Close evidence">×</button></div><div class="inspector-body">
      <div class="inspector-tabs" aria-label="Inspector view"><button data-panel="evidence" aria-pressed="true">Evidence</button>
      <button data-panel="source" aria-pressed="false">Source</button><button data-panel="timeline" aria-pressed="false">Timeline</button></div>
      <div id="inspector-content"></div></div></dialog>`;
  const drawer = $('inspector');
  const inspector = $('inspector-content');
  let trigger, selection, serial = 0;
  const runs = [left,right];
  const releases = [baseline,candidate];
  const recordsFor = (run,effect) => [...new Map((run?.records ?? []).filter(record=>record.effect===effect).map(record=>[record.id,record])).values()];
  function openInspector(side,event,effect,origin,tab = 'evidence') {
    stop();
    trigger = origin ?? trigger;
    selection = {side,event,effect,selected:event?.record ?? null};
    if (!drawer.open) drawer.showModal();
    drawInspector(tab);
  }
  async function drawInspector(tab) {
    const current = ++serial;
    const {side,event,effect,selected} = selection;
    const run = runs[side];
    const release = releases[side];
    const records = recordsFor(run,effect);
    $('inspector-context').textContent = 'Release '+release.build+' · '+release.revision;
    $('inspector-title').textContent = side && effect && rowFailures.has(effect) ? headline : event?.operation ?? 'Recorded evidence';
    for (const control of drawer.querySelectorAll('[data-panel]')) control.setAttribute('aria-pressed',String(control.dataset.panel===tab));
    if (tab==='evidence') {
      const failedClause = failed.find(clause=>clause.effect===effect);
      inspector.innerHTML = (effect && rowFailures.has(effect) && side && failedClause ? '<div class="inspector-intro"><p class="guide-caption">Contradicted guidance</p><p>'+
        escape(failedClause.text)+' is contradicted by the durable records below.</p></div>' :
        '<div class="inspector-intro"><p class="guide-caption">Observed event</p><p>'+(event ? escape(event.operation)+' · attempt '+event.attempt : 'No observation at this step.')+'</p></div>') +
        '<div class="inspector-section"><h4>Durable records</h4>'+
        (records.length ? '<ul class="witness-rows">'+records.map((record,index)=>'<li><button type="button" data-witness-record="'+index+
          '" aria-pressed="'+(selected===record.id)+'"><span>Row '+String(index+1).padStart(2,'0')+' · Attempt '+record.attempt+
          '</span><small>'+escape(record.effect)+'</small></button></li>').join('')+'</ul>' : '<p class="muted record-empty">No durable record is linked to this event.</p>')+'</div>'+
        '<dl class="inspector-facts"><div><dt>Origin</dt><dd>'+(records.length ? 'Authoritative SQLite effect readback' : 'Fixture observation')+'</dd></div>'+
        '<div><dt>Delivery</dt><dd class="delivery-value">'+deliveryNote+'</dd></div></dl>';
      for (const recordButton of inspector.querySelectorAll('[data-witness-record]')) recordButton.onclick = () => {
        const record = records[Number(recordButton.dataset.witnessRecord)];
        selection.event = run.trace.find(item=>item.record===record.id && item.attempt===record.attempt);
        selection.selected = record.id;
        for (const control of inspector.querySelectorAll('[data-witness-record]')) control.setAttribute('aria-pressed',String(control===recordButton));
      };
      return;
    }
    if (tab==='timeline') {
      inspector.innerHTML = '<div class="inspector-section"><h4>Recorded events</h4><p class="muted">Release '+escape(release.build)+'</p><ol class="inspector-timeline">'+
        (run?.trace ?? []).filter(item=>!effect||item.component===effect).map(item=>'<li><span class="attempt-badge">Attempt '+item.attempt+'</span><span>'+escape(item.operation)+'</span></li>').join('')+'</ol></div>';
      return;
    }
    if (!event || !run || state.role!=='engineer' || state.mode==='judge') {
      inspector.innerHTML = '<div class="inspector-intro"><p class="evidence-status">Source unavailable for this event or role.</p></div>';
      return;
    }
    inspector.innerHTML = '<div class="inspector-intro"><p class="evidence-status">Loading pinned source…</p></div>';
    try {
      const query = new URLSearchParams({side:side?'candidate':'baseline',run:run.id,event:event.id});
      const detail = await request('/comparisons/'+id+'/source?'+query);
      if (!drawer.open || !drawer.isConnected || current!==serial) return;
      inspector.innerHTML = '<div id="excerpt" class="source-excerpt"><div class="inspector-intro"><p class="guide-caption">Pinned source</p><p>Attempt '+detail.attempt+' · '+escape(detail.component)+' · '+escape(new Date(detail.observedAt).toISOString())+'</p></div>'+
        (detail.sources.length ? detail.sources.map(ref=>'<details class="source-ref" open><summary>'+escape(ref.state)+' · '+escape(ref.file)+':'+ref.start+'–'+ref.end+
          '</summary><p class="digest"><code>SHA-256 '+escape(ref.digest)+'</code></p>'+(ref.excerpt ? '<pre>'+escape(ref.excerpt)+'</pre>' :
          '<p class="muted">'+(ref.state==='CONTRADICTED'?'Current source differs from the recorded revision.':'Recorded source is unavailable.')+'</p>')+'</details>').join('') :
          '<p class="muted">Source evidence · UNAVAILABLE</p>')+'</div>';
    } catch (error) {
      if (drawer.open && drawer.isConnected && current===serial) inspector.textContent = error.message;
    }
  }
  $('close-inspector').onclick = () => drawer.close();
  drawer.addEventListener('close',()=>{
    // Native dialog close restores focus synchronously, then dispatches close later.
    // Do not steal focus from a control the user has reached in the interim.
    if (drawer.open) return;
    serial++;
    const active = document.activeElement;
    if (trigger?.isConnected && (!active || active===document.body || active===document.documentElement || drawer.contains(active)))
      trigger.focus();
  });
  for (const control of drawer.querySelectorAll('[data-panel]')) control.onclick = () => void drawInspector(control.dataset.panel);
  function openClause(effect,origin) {
    const side = 1;
    const events = right?.trace.filter(event=>event.component===effect && event.record) ?? [];
    const event = events.at(-1);
    openInspector(side,event,effect,origin);
    advanceDemo(4);
  }
  for (const clauseButton of result.querySelectorAll('.clause-button')) clauseButton.onclick = () => {
    const effect = clauseButton.dataset.effect;
    const clause = failed.find(item=>item.effect===effect);
    if (clause && !rowFailures.has(effect)) {
      const witness = matches.find(pair=>clause.witnesses.includes(pair.right?.id));
      if (witness?.right && witness.right.id!==right?.id) {
        showResult(guide,witness.right.id);
        [...$('result').querySelectorAll('.clause-button')].find(item=>item.dataset.effect===effect)?.click();
        return;
      }
    }
    openClause(effect,clauseButton);
  };
  if ($('open-witness')) $('open-witness').onclick = () => openClause([...rowFailures][0],$('open-witness'));
  const graph = buildGraph($('graph'),manifest.effects,[baseline.build,candidate.build],(side,event,node)=>{
    const effect = manifest.effects.find(item=>item.id===node.dataset.stage)?.id;
    openInspector(side,event,effect,node,effect?'evidence':'source');
  });
  function draw() {
    const row = rows[state.step];
    const label = row?.right?.operation ?? row?.left?.operation ?? 'Unknown';
    $('scrub').value = state.step+1;
    $('scrub').setAttribute('aria-valuetext','Step '+(state.step+1)+' of '+replayLength);
    $('step').textContent = 'Step '+(state.step+1)+'/'+replayLength+' · '+label+
      (decisive!==undefined && state.step<decisive ? ' · Summary shows the settled outcome' : '');
    graph(rows,state.step,rowFailures);
    if (!$('trace').closest('details').open) return;
    const only = $('diff-only').checked;
    const visible = rows.slice(0,state.step+1).map((item,index)=>({item,index})).filter(({item})=>!only||item.kind!=='same');
    $('hidden-events').textContent = only ? (state.step+1-visible.length)+' matching steps hidden' : '';
    $('trace').innerHTML = '<ol>'+visible.map(({item,index})=>'<li><div class="paired">'+['left','right'].map((key,side)=>{
      const event=item[key];
      return event ? '<button class="event-row'+(item.changed?' divergence':'')+'" data-index="'+index+'" data-side="'+side+'">'+
        (side?'Candidate ':'Baseline ')+escape(releases[side].build)+' · Attempt '+event.attempt+' · '+escape(event.operation)+'</button>' :
        '<span class="muted">Unknown · '+escape(item.kind)+'</span>';
    }).join('')+'</div></li>').join('')+'</ol>';
    for (const eventButton of $('trace').querySelectorAll('[data-index]')) eventButton.onclick = () => {
      const side = Number(eventButton.dataset.side);
      const event = rows[Number(eventButton.dataset.index)][side?'right':'left'];
      openInspector(side,event,manifest.effects.some(effect=>effect.id===event.component)?event.component:null,eventButton);
    };
  }
  function go(step) {
    state.step = Math.max(0,Math.min(replayLength-1,step));
    draw();
  }
  const toEnd = () => { stop(); go(replayLength-1); };
  $('restart').onclick = () => { stop(); go(0); };
  $('prev').onclick = () => { stop(); go(state.step-1); };
  $('next').onclick = () => { stop(); go(state.step+1); };
  $('outcome').onclick = toEnd;
  $('scrub').oninput = () => { stop(); go(Number($('scrub').value)-1); };
  $('trace').closest('details').ontoggle = draw;
  $('diff-only').onchange = draw;
  if ($('jump')) $('jump').onclick = () => {
    const index = decisive ?? divergence;
    go(index);
    const event = rows[index].right;
    openInspector(1,event,manifest.effects.some(effect=>effect.id===event?.component)?event.component:null,$('jump'));
    advanceDemo(4);
  };
  $('play').onclick = () => {
    stop();
    if (state.step===replayLength-1) go(0);
    const target = $('graph');
    state.timer = setInterval(()=>{
      if (document.hidden || !target.isConnected || state.step===replayLength-1) stop();
      else go(state.step+1);
    },500/Number($('speed').value));
  };
  $('pause').onclick = stop;
  const updatePan = () => {
    const view = $('map-view');
    const max = Math.max(0, view.scrollWidth - view.clientWidth);
    $('pan-left').disabled = view.scrollLeft <= 0;
    $('pan-right').disabled = view.scrollLeft >= max - 1;
    $('fit').disabled = state.zoom === 1 && view.scrollLeft === 0;
  };
  const zoom = amount => { state.zoom = Math.max(.75,Math.min(2,amount)); $('graph').style.zoom = state.zoom; updatePan(); };
  $('plus').onclick = () => zoom(state.zoom+.25);
  $('minus').onclick = () => zoom(state.zoom-.25);
  $('fit').onclick = () => { zoom(1); $('map-view').scrollLeft=0; };
  $('pan-left').onclick = () => { $('map-view').scrollLeft-=110; updatePan(); };
  $('pan-right').onclick = () => { $('map-view').scrollLeft+=110; updatePan(); };
  $('map-view').onscroll = updatePan;
  state.resizeObserver = new ResizeObserver(updatePan);
  state.resizeObserver.observe($('map-view'));
  updatePan();
  for (const control of result.querySelectorAll('[data-mobile-tab]')) control.onclick = () => {
    result.dataset.mobile = control.dataset.mobileTab;
    for (const item of result.querySelectorAll('[data-mobile-tab]')) item.setAttribute('aria-pressed',String(item===control));
    if (control.dataset.mobileTab==='replay') $('trace').closest('details').open = true;
  };
  $('view-run').onchange = () => { showResult(guide,$('view-run').value); $('view-run').focus(); };
  if ($('replacement')) {
    $('replacement').value = state.workflow === 'equipment'
      ? 'After a timeout, check your equipment reservation or contact the equipment desk before trying again.'
      : 'After a timeout, check your registration status or contact the organiser before trying again.';
    // A delayed approval/history response belongs to the captured comparison and its rendered controls.
    // Never find those controls again by ID after an await: a replacement comparison may have reused them.
    const replacement = $('replacement'), reviewState = $('review-state'), reviewRecords = $('review-records');
    const evidence = state.result.reviewEvidence;
    const currentReview = target => target.isConnected && state.result?.id === id && state.result.reviewEvidence === evidence;
    if ($('approve')) action('approve',async()=>{
      const text = replacement.value;
      const review = await request('/comparisons/'+id+'/reviews',{text,evidence});
      if (currentReview(reviewState) && replacement.value === text)
        reviewState.textContent = 'Approved by '+review.reviewer+'. This comparison finding remains recorded.';
    });
    action('review-history',async()=>{
      const {reviews}=await request('/comparisons/'+id+'/reviews');
      if (!currentReview(reviewRecords)) return;
      reviewRecords.innerHTML = reviews.length ? '<ul>'+reviews.map(review=>'<li>'+escape(review.text)+' · '+escape(review.reviewer)+' · '+
        (review.current?'Current':escape(review.invalidationReason))+'</li>').join('')+'</ul>' : 'No approvals for this comparison.';
    });
    $('replacement').oninput = () => { $('review-state').textContent = 'Wording changed. Review approval required.'; };
  }
  draw();
}

const openingContent = document.createDocumentFragment();
function showOpening(visible) {
  const opening = $('opening');
  if (visible) opening.append(openingContent);
  else openingContent.append(...opening.childNodes);
  opening.hidden = !visible;
  $('landing-styles').disabled = !visible;
}
function clear() {
  stop();
  state.resizeObserver?.disconnect();
  state.resizeObserver = null;
  state.epoch++;
  $('workspace').replaceChildren();
  $('workspace').classList.remove('result-ready');
  $('workspace').hidden = true;
  showOpening(false);
  $('login').hidden = false;
  $('workspace-link').textContent = 'Open workspace';
  state.claim = null;
  state.result = null;
  state.intent = null;
  state.data = null;
  state.role = null;
  state.view = null;
  state.selection = null;
  state.selectedRun = null;
  state.cookedDemo = null;
  demo = null;
}
const cookedPredicates = [['eq','Exactly'],['lte','At most'],['gte','At least'],['exists','Exists'],['absent','Absent']];
const cookedEffects = [['ticket','Pickup tickets','tickets','pickup ticket'],['held','Held meal-pass credits','credits','held meal-pass credit']];
const cookedScenario = 'saved-response-lost';
const cookedNativeScenario = 'native-503-prewrite';
const cookedMessage = 'Pickup service unavailable. Please try again.';
const cookedScenarioLabels = {
  [cookedScenario]: 'Saved response lost · same device and request ID · one retry',
  [cookedNativeScenario]: 'Native HTTP 503 before durable write · same request ID · one retry'
};
function cookedObligationLabel(obligation) {
  const effect = cookedEffects.find(([id])=>id===obligation.effect);
  const operator = cookedPredicates.find(([id])=>id===obligation.predicate)?.[1] ?? obligation.predicate;
  return ['exists','absent'].includes(obligation.predicate) ? `${effect?.[1] ?? obligation.effect} · ${operator}` :
    `${operator} ${obligation.value} ${obligation.value===1 ? effect?.[3] ?? obligation.unit : effect?.[1].toLowerCase() ?? obligation.unit}`;
}

function bindCookedInvestigation(runId) {
  const panel = $('cooked-investigation');
  const output = $('cooked-investigation-output');
  const saved = $('cooked-investigation-saved');
  const start = $('cooked-investigation-start');
  const cancel = $('cooked-investigation-cancel');
  const resume = $('cooked-investigation-resume');
  const notice = $('cooked-investigation-notice');
  const route = '/cooked/runs/'+runId+'/investigations';
  let current;
  let watcher = 0;
  let loaded = false;

  function paint(snapshot) {
    current = snapshot;
    const running = snapshot.status==='running';
    const showPossibilities = output.querySelector('details')?.open;
    start.disabled = running;
    cancel.hidden = !running;
    resume.hidden = !['cancelled','interrupted'].includes(snapshot.status);
    output.innerHTML = `<div class="investigation-card${running?' running':''}">
      <div class="investigation-top"><div><p class="guide-caption">Investigation trace</p><h3>${escape(snapshot.finding ?? 'Collecting evidence')}</h3></div>
        <p class="investigation-cost">Actual cost ${escape(String(snapshot.cost))} of ${escape(String(snapshot.budget))}</p></div>
      <ol class="investigation-events">${(snapshot.events ?? []).map(event=>`<li class="event-item kind-${escape(event.kind)}">
        <span class="attempt-badge">${escape(({plan:'Plan',observation:'Observation',stop:'Stop'})[event.kind] ?? event.kind)}</span><div>
        ${event.tool ? `<p><strong>${escape(event.tool)}</strong>${event.cost===undefined?'':(event.kind==='plan'?' · Expected cost ':' · Charged cost ')+escape(String(event.cost))}</p>` : ''}
        ${event.reason ? `<p>${escape(event.reason)}</p>` : ''}
        ${event.summary ? `<p>${escape(event.summary)}</p>` : ''}</div></li>`).join('')}</ol>
      ${(snapshot.possibilities ?? []).length ? `<details${showPossibilities?' open':''}><summary>Remaining clause possibilities</summary>
        <ul>${snapshot.possibilities.map(item=>'<li>'+escape(item.side)+' · '+escape(item.effect)+' · '+(item.possibleStatuses ?? []).map(escape).join(' / ')+'</li>').join('')}</ul></details>` : ''}
      <p class="stop-state${running?' running':''}">${running?'<span class="pulse-dot" aria-hidden="true"></span>':''}${escape(snapshot.status)} · ${escape(snapshot.reason || 'Waiting for an authorised check')}</p></div>`;
    notice.textContent = [snapshot.status,snapshot.reason,'Cost '+snapshot.cost+' of '+snapshot.budget].filter(Boolean).join(' · ');
  }

  function list(snapshots) {
    saved.replaceChildren(new Option('Choose a saved investigation',''));
    for (const snapshot of snapshots) saved.append(new Option(saved.options.length+'. '+snapshot.status+' · Cost '+snapshot.cost,snapshot.id));
  }

  async function refresh() {
    const result = await request(route);
    if (!panel.isConnected) return;
    list(result.investigations ?? []);
    if (current) saved.value = current.id;
  }

  async function watch(id,initial) {
    const revision = ++watcher;
    let snapshot = initial;
    do {
      snapshot ??= await request('/cooked/investigations/'+id);
      if (!panel.isConnected || revision!==watcher) return;
      paint(snapshot);
      if (snapshot.status!=='running') break;
      snapshot = undefined;
      await new Promise(resolve=>setTimeout(resolve,160));
    } while (panel.isConnected && revision===watcher);
    if (panel.isConnected && revision===watcher) await refresh();
  }

  async function safely(fn) {
    try { await fn(); }
    catch (error) {
      if (!panel.isConnected) return;
      notice.textContent = error.message;
      start.disabled = false;
    }
  }

  panel.ontoggle = () => {
    if (panel.open && !loaded) void safely(async()=>{ await refresh(); loaded = true; });
  };
  saved.onchange = () => { if (saved.value) void safely(()=>watch(saved.value)); };
  start.onclick = () => safely(async()=>{
    const budget = $('cooked-investigation-budget');
    if (!budget.reportValidity()) return;
    start.disabled = true;
    const result = await request(route,{key:uuid(),budget:budget.valueAsNumber,start:$('cooked-investigation-initial').value});
    await watch(result.id);
  });
  for (const [button,command] of [[cancel,'cancel'],[resume,'resume']]) button.onclick = () => safely(async()=>{
    const snapshot = await request('/cooked/investigations/'+current.id+'/'+command,{});
    await watch(snapshot.id,snapshot);
  });
}

function bindCookedWording(runId) {
  const panel = $('cooked-wording');
  const notice = $('cooked-wording-notice');
  const route = '/cooked/runs/'+runId+'/wording';
  const cards = [...panel.querySelectorAll('[data-wording-audience]')];
  const serverDrafts = new Map();
  const client = new Map();
  let loaded = false;
  let requestGeneration = 0;

  function clientState(audience) {
    let c = client.get(audience);
    if (!c) { c = { editVersion: 0, dirty: false, state: 'unsaved', generation: 0 }; client.set(audience, c); }
    return c;
  }

  function statusText(serverDraft, c) {
    if (c.dirty && c.state === 'conflict') return 'Conflict — wording changed elsewhere; reload and retry';
    if (c.dirty && c.state === 'retry') return 'Save failed — retry to keep your wording';
    if (c.dirty) return 'Unsaved wording';
    if (!serverDraft?.revision) return 'Draft not saved';
    if (!serverDraft.current) return serverDraft.invalidationReason ?? 'Approval requires current evidence';
    if (serverDraft.approved) return 'Approved locally';
    return 'Saved for local approval';
  }

  function paint(card) {
    const audience = card.dataset.wordingAudience;
    const editor = card.querySelector('textarea');
    const approve = card.querySelector('[data-wording-approve]');
    const status = card.querySelector('[data-wording-status]');
    const serverDraft = serverDrafts.get(audience);
    const c = clientState(audience);
    if (!c.dirty && serverDraft) editor.value = serverDraft.text;
    const changed = c.dirty || (serverDraft && editor.value !== serverDraft.text);
    approve.disabled = !serverDraft?.current || serverDraft?.approved || changed;
    status.textContent = statusText(serverDraft, c);
    card.dataset.wordingEditVersion = String(serverDraft?.editVersion ?? c.editVersion);
    card.dataset.wordingDirty = String(c.dirty);
  }

  function renderAll() { for (const card of cards) paint(card); }

  async function safely(fn) {
    notice.textContent = '';
    try { await fn(); } catch (error) { if (panel.isConnected) notice.textContent = error.message; }
  }

  function applyServerDrafts(result, gen) {
    if (gen !== requestGeneration) return;
    const incoming = new Map((result.drafts ?? []).map(d => [d.audience, d]));
    for (const card of cards) {
      const audience = card.dataset.wordingAudience;
      const c = clientState(audience);
      const incomingDraft = incoming.get(audience);
      if (!c.dirty && incomingDraft) {
        serverDrafts.set(audience, incomingDraft);
        c.editVersion = incomingDraft.editVersion ?? 0;
      }
      paint(card);
    }
  }

  panel.ontoggle = () => {
    if (panel.open && !loaded) {
      const gen = ++requestGeneration;
      void safely(async () => {
        const result = await request(route);
        if (panel.isConnected) { applyServerDrafts(result, gen); loaded = true; }
      });
    }
  };

  for (const card of cards) {
    const audience = card.dataset.wordingAudience;
    const editor = card.querySelector('textarea');
    editor.oninput = () => {
      const c = clientState(audience);
      c.dirty = true;
      c.state = 'unsaved';
      c.generation = ++requestGeneration;
      paint(card);
    };
    card.querySelector('[data-wording-save]').onclick = async () => {
      notice.textContent = '';
      if (!editor.reportValidity()) return;
      const c = clientState(audience);
      c.dirty = false; c.state = 'saving';
      const gen = ++requestGeneration;
      c.generation = gen;
      try {
        const result = await request(route, { action: 'save', audience, text: editor.value, expectedEditVersion: c.editVersion });
        if (gen !== requestGeneration) return;
        c.dirty = false; c.state = 'saved';
        applyServerDrafts(result, gen);
        paint(card);
      } catch (error) {
        if (gen !== requestGeneration) return;
        c.dirty = true;
        c.state = /changed elsewhere/.test(error.message || '') ? 'conflict' : 'retry';
        paint(card);
        notice.textContent = error.message || 'Save failed.';
      }
    };
    card.querySelector('[data-wording-approve]').onclick = async () => {
      notice.textContent = '';
      const serverDraft = serverDrafts.get(audience);
      const c = clientState(audience);
      const gen = ++requestGeneration;
      c.generation = gen;
      try {
        const result = await request(route, { action: 'approve', audience,
          revision: serverDraft?.revision ?? null,
          editVersion: c.editVersion ?? serverDraft?.editVersion ?? null });
        if (gen !== requestGeneration) return;
        c.dirty = false; c.state = 'saved';
        applyServerDrafts(result, gen);
        paint(card);
      } catch (error) {
        if (gen !== requestGeneration) return;
        paint(card);
        notice.textContent = error.message || 'Approval failed.';
      }
    };
  }
}

async function showCooked(selectedReview) {
  stop();
  state.resizeObserver?.disconnect();
  state.view = 'cooked';
  const epoch = state.epoch;
  const experiment = state.cookedDemo;
  const experimentText = experiment === 'incomplete' ? 'Collect a fresh comparison, then withhold the terminal readback to see what remains unresolved.' :
    experiment === 'investigation' ? 'Collect a fresh comparison, then start an investigation from HTTP observations alone.' :
    'Confirm a retry interpretation, then collect fresh observations from the local Cooked application.';
  $('workspace').innerHTML = `${viewHeader('cooked', 'Cooked pickup', 'External application · Isolated local runner')}
    ${experiment ? `<p class="muted" id="cooked-experiment-path">${experimentText}</p>` : ''}
    <div class="cooked-setup">
      <div class="grid step-grid">
        <section class="panel step-card">
          <div class="card-heading"><p class="eyebrow"><span>01</span> Scope</p><h2>Choose revisions</h2></div>
          <p class="muted">The candidate is an intentionally seeded test fault.</p>
          <div class="grid compact-grid spaced">
            <label>Baseline<select id="cooked-baseline"><option value="authentic-9016008">Authentic 9016008</option><option value="seeded-mutant">Seeded candidate</option></select></label>
            <label>Candidate<select id="cooked-candidate"><option value="seeded-mutant">Seeded candidate</option><option value="authentic-9016008">Authentic 9016008</option></select></label>
          </div>
          <p class="muted spaced">Both runs use a fresh synthetic device, an isolated store and the actual pickup route.</p>
        </section>
        <section class="panel step-card">
          <div class="card-heading"><p class="eyebrow"><span>02</span> Guidance</p><h2>Choose a saved interpretation</h2></div>
          <label>Guidance review<select id="cooked-guidance"><option value="">Choose a confirmed review</option></select></label>
          <div id="cooked-binding" class="spaced"></div>
          <label class="check-inline spaced"><input id="cooked-confirm" type="checkbox" disabled> Apply this reviewed scenario to the selected revisions</label>
          <div class="actions spaced"><button id="cooked-review" class="primary" disabled>Bind review to revisions</button><button id="cooked-source">Review Cooked source guidance</button></div>
          <p id="cooked-review-status" class="muted spaced" role="status"></p>
        </section>
      </div>
      <section class="panel cooked-runner spaced">
        <div class="runner-head"><div class="card-heading"><p class="eyebrow"><span>03</span> Run</p><h2>Isolated comparison</h2></div>
        <div class="actions"><button id="cooked-run" class="primary" disabled>Run isolated comparison</button><button id="cooked-refresh">Refresh saved runs</button><button id="cooked-cancel" hidden>Cancel collection</button></div></div>
        <p id="cooked-status" class="muted spaced" role="status">Bind a reviewed interpretation to run the comparison.</p>
        <label class="spaced">Comparison evidence<select id="cooked-evidence-run"><option value="">Collect fresh observations</option></select></label>
        <div id="cooked-saved" class="saved-runs"></div>
      </section>
    </div>
    <div id="cooked-result" class="cooked-result spaced"></div>`;
  bindWorkspaceChrome('cooked');
  window.scrollTo(0,0);
  $('cooked-source').onclick = () => showAnalysis('cooked');
  const guidanceSelect = $('cooked-guidance');
  const { reviews } = await request('/guidance-reviews?project=cooked');
  if (!guidanceSelect.isConnected || state.epoch!==epoch) return;
  const guidanceById = new Map(reviews.filter(item=>!item.stale && ['confirm','edit'].includes(item.decision) &&
    [cookedScenario,cookedNativeScenario].includes(item.scenario) && item.obligations?.length).map(item=>[item.id,item]));
  for (const item of guidanceById.values()) {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.interpretation;
    guidanceSelect.append(option);
  }
  if (guidanceById.has(selectedReview)) guidanceSelect.value = selectedReview;
  let review = null;
  const invalidate = () => {
    review = null;
    $('cooked-confirm').checked = false;
    $('cooked-review').disabled = true;
    $('cooked-run').disabled = true;
    $('cooked-review-status').textContent = 'Confirm the reviewed scenario and revisions to continue.';
  };
  const showBinding = () => {
    const item = guidanceById.get(guidanceSelect.value);
    $('cooked-confirm').disabled = !item;
    $('cooked-binding').innerHTML = item ? `<blockquote>${escape(item.interpretation)}</blockquote>
      <p class="muted spaced">${escape(cookedScenarioLabels[item.scenario] ?? 'Reviewed scenario')} · Terminal SQLite readback</p>
      <ul>${item.obligations.map(obligation=>'<li>'+escape(cookedObligationLabel(obligation))+'</li>').join('')}</ul>` :
      '<p class="muted">Discover the source message and record a separate retry interpretation before running a comparison.</p>';
  };
  showBinding();
  guidanceSelect.onchange = () => { invalidate(); showBinding(); };
  $('cooked-baseline').onchange = invalidate;
  $('cooked-candidate').onchange = invalidate;
  $('cooked-confirm').onchange = () => {
    if ($('cooked-confirm').checked) $('cooked-review').disabled = false;
    else invalidate();
  };
  action('cooked-review',async()=>{
    const control = $('cooked-confirm');
    const binding = {guidanceReviewId:guidanceSelect.value,baseline:$('cooked-baseline').value,candidate:$('cooked-candidate').value,confirmed:true};
    const saved = await request('/cooked/reviews',binding);
    if (!control.isConnected || !control.checked || binding.guidanceReviewId!==guidanceSelect.value ||
      binding.baseline!==$('cooked-baseline').value || binding.candidate!==$('cooked-candidate').value) return;
    review = saved;
    const boundScenario = saved.binding?.scenario;
    $('cooked-review-status').textContent = `Interpretation saved for ${cookedScenarioLabels[boundScenario] ?? 'the reviewed scenario'}.`;
    $('cooked-run').disabled = false;
  });
  const show = run => {
    const target = $('cooked-result');
    if (!target) return;
    if (run.status !== 'complete') {
      target.innerHTML = '<section class="panel"><p>'+escape(run.reason || run.status || 'Waiting for the isolated runner')+'</p></section>';
      return;
    }
    const value = run.result ?? run;
    if (value.historical) {
      target.innerHTML = `<section class="panel spaced"><h2>Historical comparison</h2>
        <p class="muted">This collection predates the current installation inventory. Run a fresh comparison for a current evaluation.</p>
        <a href="/cooked/runs/${escape(run.id)}/export" download="cooked-comparison.json">Export historical comparison</a></section>`;
      return;
    }
    const sides = [value.baseline,value.candidate];
    const selectedRevisions = new Set(sides.map(side=>side.revision));
    const observations = (value.observations ?? []).filter(item=>selectedRevisions.has(item.revision ?? item.build));
    const records = (value.records ?? []).filter(item=>selectedRevisions.has(item.revision));
    const withheld = value.evidenceState === 'missing';
    const refuted = value.candidate?.status === 'Refuted';
    const unresolved = value.candidate?.status === 'Unresolved';
    const source = value.binding?.candidate;
    const scenarioName = cookedScenarioLabels[value.binding?.scenario] ?? 'Reviewed retry scenario';
    const nativeClaim = value.sourceClaim;
    const nativeClaimMarkup = value.binding?.scenario===cookedNativeScenario ? `<p class="native-claim ${nativeClaim?.observed===true?'verified':'unverified'}" role="status">
      <strong>${nativeClaim?.observed===true?'Native 503 boundary observed':'Native 503 boundary not established'}</strong>
      <span>${escape(nativeClaim?.reason ?? 'No validated native 503 readback was supplied for this comparison.')}</span></p>` : '';
    const cookedApplicability = sides.map(side=>`<section class="applicability-side"><h4>${escape(side.revision)}</h4>${(side.clauses ?? []).map(clause=>{
      const coverage=clause.coverage;
      return `<p><strong>${escape(clause.text ?? clause.id ?? clause.effect ?? 'Obligation')}</strong><br>${coverage ?
        `${coverage.applicable ?? 0} applicable · ${coverage.notApplicable ?? 0} not applicable · ${coverage.applicabilityUnresolved ?? 0} applicability unresolved` :
        'Applicability reporting metadata unknown (saved before this field was recorded).'}</p>`;
    }).join('') || '<p class="muted">No obligation coverage is available.</p>'}</section>`).join('');
    const cookedDiagnostics = sides.flatMap(side=>(side.diagnostics ?? []).map(item=>`<li><strong>${escape(side.revision)} · ${escape(item.id ?? item.effect ?? 'Obligation')}</strong> · ${escape(item.scenario ?? 'Unknown case')} #${escape(String(item.repetition ?? '?'))}: ${escape(({applicable:'Applicable','not-applicable':'Not applicable','applicability-unresolved':'Applicability unresolved'})[item.applicability] ?? 'Applicability reporting metadata unknown')}${item.reason ? ' · '+escape(item.reason) : ''}${item.excludedObservations?.length ? '<ul>'+item.excludedObservations.map(exclusion=>'<li>Row '+(Number(exclusion.index)+1)+': '+escape(exclusion.code ?? 'excluded')+(exclusion.field ? ' · '+escape(exclusion.field) : '')+' · '+escape(exclusion.message ?? '')+'</li>').join('')+'</ul>' : ''}</li>`)).join('');
    const cookedEvidenceDiagnostics=(value.evidenceDiagnostics ?? []).map(item=>`<li>${escape(item.code ?? 'Diagnostic')}${item.field ? ' · '+escape(item.field) : ''}${item.effect ? ' · '+escape(item.effect) : ''}: ${escape(item.message ?? 'Evidence could not be used')}${item.mayContinue===true ? ' · independent evidence may continue' : item.mayContinue===false ? ' · evaluation blocked' : ''}${item.affectsCompleteness ? ' · affects completeness' : ''}</li>`).join('');
    target.innerHTML = `<div class="result-head cooked-result-head">
        <div class="result-title"><p class="eyebrow">${run.sourceRunId ? 'Re-evaluation of saved readback' : 'External comparison'} · ${withheld ? 'Readback withheld' : 'Collected evidence'}</p><h2>${escape(value.finding)}</h2></div>
        <p class="result-meta">${escape(value.provenance ?? 'Local synthetic Cooked experiment')} · Delivery ${escape(String(value.delivery ?? 'Unknown'))}</p>
      </div>
      <div class="guidance-strip"><div class="strip-head"><p class="guide-caption">Reviewed retry scenario · ${escape(scenarioName)}</p>
        <span class="tag ${refuted ? 'warn' : unresolved ? '' : 'ok'}">${refuted ? 'Candidate contradicted' : unresolved ? 'Candidate unresolved' : 'Supported in tested cases'}</span></div>
        <blockquote>${escape(value.binding?.interpretation ?? value.claim?.text ?? '')}</blockquote>${nativeClaimMarkup}</div>
      ${source ? `<details class="detail-card"><summary>Original source message · ${escape(value.sourceClaim?.status ?? 'Unverified for this run')}</summary>
        <blockquote>${escape(source.text)}</blockquote><p class="muted">${escape(value.sourceClaim?.trigger ?? '')}.</p>
        <p class="muted">${escape(value.sourceClaim?.reason ?? 'The injected caller timeout comes from a withheld successful response. Runtime display of the source message remains unverified.')}</p></details>` : ''}
      <div class="outcome-layout cooked-layout">
        <section class="summary-area" aria-label="Cooked predicate outcomes">
          <div class="summary-head"><p class="guide-caption">Predicate readback</p><h3>Reviewed pickup effects</h3></div>
          <div class="table-wrap"><table class="effect-table"><thead><tr><th scope="col">Predicate</th><th scope="col">Baseline<br>${escape(sides[0].revision)}</th><th scope="col">Candidate<br>${escape(sides[1].revision)}</th></tr></thead><tbody>
            ${(value.candidate?.clauses ?? []).map((clause,index)=>'<tr'+(clause.status==='Refuted'?' class="failed"':'')+'><th scope="row">'+escape(clause.text)+'</th>'+
              sides.map(side=>'<td>'+escape(side.clauses[index]?.status ?? 'Unresolved')+'</td>').join('')+'</tr>').join('')}
          </tbody></table></div>
          <p class="muted spaced">Held credits are derived from the same durable pickup orders as tickets. Delivery evidence was not collected.</p>
        </section>
        <section class="cooked-side" aria-label="Collected evidence">
          <div class="panel inset-panel"><h3>Runner observations</h3>
            ${observations.map(item=>`<div class="observation-card"><h4>${escape(item.build)}</h4><dl class="metric-list">
              <div><dt>First server</dt><dd>${escape(String(item.firstServerStatus))}</dd></div>
              <div><dt>Injected caller</dt><dd>${escape(String(item.callerFirstStatus))}</dd></div>
              <div><dt>Retry response</dt><dd>${escape(String(item.retryServerStatus))}</dd></div>
              ${!withheld && item.after ? `<div><dt>After: tickets / held</dt><dd>${escape(String(item.after.ticket))} / ${escape(String(item.after.held))}</dd></div>` : ''}
            </dl></div>`).join('')}
            <p class="muted">The runner withholds the actual first response and injects a caller-visible gateway timeout. The retry reaches the pickup route.</p></div>
        </section>
      </div>
      <section class="cooked-records panel spaced"><h3>Collected terminal records</h3>
        ${records.length ? records.map(side=>`<div class="record-group"><h4>${escape(side.revision)}</h4><ul>${side.effects.map(effect=>'<li><span class="record-effect">'+escape(effect.effect)+'</span><span> '+escape(String(effect.count))+'</span><span class="record-refs"> · '+effect.records.map(escape).join(', ')+'</span></li>').join('')}</ul></div>`).join('') :
          '<p class="muted">No terminal readback was supplied. Outcomes that require durable records remain unresolved.</p>'}
        <p class="muted">The record labels are redacted references. No delivery evidence was collected.</p>
      </section>
      <details class="applicability-summary spaced"><summary>Applicability and diagnostic summary</summary>
        <p class="muted">Applicability is reported separately from the evidence result. Missing metadata means the saved record predates applicability reporting.</p>
        <div class="applicability-grid">${cookedApplicability}</div>
        ${cookedDiagnostics ? '<h4>Case applicability and exclusions</h4><ul>'+cookedDiagnostics+'</ul>' : '<p class="muted">Per case reporting metadata unknown for this saved comparison.</p>'}
        ${cookedEvidenceDiagnostics ? '<h4>Comparison evidence diagnostics</h4><ul>'+cookedEvidenceDiagnostics+'</ul>' : ''}
      </details>
      <details class="detail-card spaced" id="cooked-investigation"><summary>Investigate the release finding</summary>
        <p class="muted">Choose what the investigation knows at the start. It selects authorised checks within the cost budget.</p>
        <div class="cooked-investigation-controls">
          <label>Starting evidence<select id="cooked-investigation-initial"><option value="http-only">HTTP observations only</option><option value="current">Current evaluation evidence</option></select></label>
          <label>Investigation budget<input id="cooked-investigation-budget" type="number" min="0" max="30" step="1" value="10" required></label>
          <div class="actions"><button id="cooked-investigation-start" class="primary">Start investigation</button><button id="cooked-investigation-cancel" hidden>Cancel investigation</button><button id="cooked-investigation-resume" hidden>Resume investigation</button></div>
        </div>
        <label class="spaced">Saved investigations<select id="cooked-investigation-saved"><option value="">Choose a saved investigation</option></select></label>
        <p id="cooked-investigation-notice" class="muted spaced" role="status"></p><div id="cooked-investigation-output"></div>
      </details>
      <details class="detail-card spaced" id="cooked-wording"><summary>Draft guidance for review</summary>
        <p class="muted">Save and approve audience-specific wording locally. Use individual case evidence when advising someone about a pickup.</p>
        <blockquote>${escape(value.binding?.interpretation ?? value.claim?.text ?? '')}</blockquote>
        <div class="recommendation-grid">${(value.recommendations ?? []).map((item,index)=>`<section class="recommendation-card" aria-label="${escape(item.audience)} wording" data-wording-audience="${escape(item.audience)}">
          <h3>${escape(item.audience)}</h3><label>Proposed wording<textarea rows="3" id="cooked-wording-${index}" maxlength="4000" required>${escape(item.text)}</textarea></label>
          <p class="muted">${escape(item.evidence.length?item.evidence.join(', '):'No decisive readback')}. ${escape(item.assumptions.join(' '))}</p>
          <div class="actions spaced"><button data-wording-save>Save draft</button><button data-wording-approve disabled>Approve locally</button></div><p data-wording-status class="muted spaced" role="status"></p></section>`).join('')}</div>
        <p id="cooked-wording-notice" class="muted spaced" role="status"></p>
      </details>
      <section class="reevaluation spaced"><div><p class="eyebrow">Re-evaluation</p><h3>Test the conclusion when readback is missing</h3></div>
        <div class="actions"><button id="cooked-missing">Re-evaluate without readback</button><button id="cooked-available">Re-evaluate with collected evidence</button><a href="/cooked/runs/${escape(run.id)}/export" download="cooked-comparison.json">Export current comparison</a></div>
        <p id="cooked-reevaluation" role="status" class="reevaluation-status"></p></section>`;
    bindCookedInvestigation(run.id);
    bindCookedWording(run.id);
    for (const [buttonId,evidence] of [['cooked-missing','missing'],['cooked-available','available']]) {
      action(buttonId,async()=>{
        const outcome = await request('/cooked/runs/'+run.id+'/reevaluate',{evidence});
        show(outcome);
        if ($('cooked-reevaluation')) $('cooked-reevaluation').textContent = outcome.finding ?? outcome.result?.finding ?? outcome.status;
      });
    }
  };
  async function refresh() {
    const saved = await request('/cooked/runs');
    if (!guidanceSelect.isConnected || state.epoch!==epoch) return;
    $('cooked-saved').replaceChildren();
    const choices = $('cooked-evidence-run');
    const previous = choices.value;
    choices.replaceChildren(new Option('Collect fresh observations',''));
    for (const run of saved.runs ?? []) {
      const button = document.createElement('button');
      const pair = run.baseline && run.candidate ? ` · ${run.baseline} → ${run.candidate}` : '';
      button.textContent = 'Saved comparison · '+(run.historical?'historical':run.status ?? 'unknown')+pair;
      button.onclick = async () => {
        try { show(await request('/cooked/runs/'+run.id)); }
        catch (error) { if (guidanceSelect.isConnected) $('cooked-status').textContent = error.message; }
      };
      $('cooked-saved').append(button);
      if (run.status==='complete' && !run.historical) choices.append(new Option('Reuse saved readback'+pair+' · '+new Date(run.finishedAt).toLocaleString(),run.id));
    }
    if ([...choices.options].some(option=>option.value===previous)) choices.value = previous;
  }
  action('cooked-refresh',refresh);
  let activeRunId;
  action('cooked-cancel', async () => {
    if (activeRunId) await request('/cooked/runs/'+activeRunId+'/cancel', {});
  });
  action('cooked-run',async()=>{
    const status = $('cooked-status');
    status.dataset.state = 'starting';
    status.textContent = 'Starting the isolated pickup experiment.';
    $('cooked-run').disabled = true;
    const binding = review;
    const sourceRunId = $('cooked-evidence-run').value;
    const phases = { queued:'Collection queued', verify:'Checking source and installed dependencies', boot:'Waiting for the pickup endpoint',
      preparation:'Preparing disposable workspaces', authentic:'Executing the reference application',
      mutant:'Executing the seeded candidate', complete:'Readback collected; validating the comparison' };
    let run;
    try {
      run = await request('/cooked/reviews/'+binding.id+'/run', {background:true, ...(sourceRunId?{sourceRunId}:{})});
      activeRunId = run.id;
      while (run.status === 'running' || run.status === 'pending') {
        if (!status.isConnected || state.epoch!==epoch) return;
        $('cooked-cancel').hidden = false;
        status.dataset.state = 'running';
        status.textContent = `${phases[run.phase] ?? 'Running the isolated pickup experiment'} · ${Math.floor((run.elapsedMs ?? 0)/1000)} s elapsed`;
        await new Promise(resolve=>setTimeout(resolve,750));
        if (!status.isConnected || state.epoch!==epoch) return;
        run = await request('/cooked/runs/'+activeRunId);
      }
      if (!status.isConnected || state.epoch!==epoch) return;
      if (run.status === 'complete' && !sourceRunId && experiment === 'incomplete') {
        run = await request('/cooked/runs/'+run.id+'/reevaluate',{evidence:'missing'});
      }
    } catch (error) {
      if (status.isConnected && state.epoch===epoch) {
        status.dataset.state = 'failed';
        status.textContent = error.message;
      }
      return;
    } finally {
      activeRunId = undefined;
      if (status.isConnected) {
        $('cooked-cancel').hidden = true;
        if (review===binding) $('cooked-run').disabled = false;
      }
    }
    if (!status.isConnected || state.epoch!==epoch) return;
    status.dataset.state = run.status;
    status.textContent = run.status === 'complete' ? (sourceRunId ? 'Comparison evaluated from saved readback.' :
      `Fresh comparison complete${Number.isFinite(run.elapsedMs) ? ' in '+(run.elapsedMs/1000).toFixed(1)+' s' : ''}.`) :
      (run.reason ?? 'Comparison did not complete.');
    show(run);
    if (run.status === 'complete' && !sourceRunId && experiment === 'investigation') {
      const panel = $('cooked-investigation');
      if (panel) { panel.open = true; panel.querySelector('summary')?.focus({preventScroll:true}); panel.scrollIntoView({block:'start'}); }
    }
    await refresh();
  });
  await refresh();
}

function showAnalysis(selectedProject) {
  stop();
  state.resizeObserver?.disconnect();
  state.view = 'source';
  $('workspace').innerHTML = `${viewHeader('source', 'Source analysis', 'Inferred from local source')}
    <section class="panel source-setup">
      <div class="source-setup-head">
        <div><h2>Inspect a source project</h2><p class="muted">Static analysis proposes candidates. Display, triggers and durable effects still need review and runtime evidence.</p></div>
        <div class="source-controls"><label>Source project<select id="analysis-project">
        <option value="bundled">Workshop and equipment implementation</option><option value="library">Held-out library fixture</option>
        <option value="library-runtime">Library reservation runtime</option><option value="cooked">Cooked pickup source</option>
        </select></label><button id="analyse" class="primary">Analyse source</button></div>
      </div>
      <p id="analysis-status" class="source-status" role="status">Choose a source project to generate a draft workflow.</p>
      <div id="analysis-result"></div>
    </section>`;
  bindWorkspaceChrome('source');
  let project;
  $('analysis-project').onchange = () => {
    $('analysis-result').replaceChildren();
    $('analysis-status').textContent = 'Analyse the selected source project.';
  };
  action('analyse', async () => {
    project = $('analysis-project').value;
    $('analysis-status').textContent = 'Reading source and resolving supported calls…';
    let report;
    try { report = await request('/source-analysis',{project}); }
    catch (error) { $('analysis-status').textContent = 'Source analysis failed.'; throw error; }
    if (!$('analysis-result') || project !== $('analysis-project').value) return;
    $('analysis-status').textContent = report.files.length + ' source files · ' + report.components.length + ' components · ' +
      report.edges.length + ' relationships · ' + report.unresolved.length + ' unresolved dependencies';
    const list = (items,empty) => items.length ? '<ul class="source-node-list">' + items.slice(0,18).map(node => '<li>' + escape(node.label) +
      ' · <code>' + escape(node.source.file) + ':' + node.source.startLine + '</code></li>').join('') + '</ul>' : '<p class="muted">' + empty + '</p>';
    $('analysis-result').innerHTML = '<div class="analysis-report"><section class="analysis-block spaced"><h2>Discovered guidance</h2><p class="muted">Static candidates only. Display, triggers and effects need review and runtime evidence.</p>'+
      (report.guidance.length ? '<ol class="guidance-list">'+report.guidance.map((item,index)=>'<li><div><p>'+escape(item.text)+'</p><p class="muted">'+escape(item.source.file)+':'+item.source.startLine+' · Inferred; see saved reviews below</p></div>'+(project==='cooked'?'<button type="button" data-guidance="'+index+'">Review instruction</button>':'')+'</li>').join('')+'</ol>' : '<p class="muted">No supported guidance candidates found.</p>')+
      '<div id="guidance-review"></div><div id="guidance-review-history"></div></section>'+
      '<details class="detail-card spaced"><summary>Source files and inferred relationships</summary>'+
      '<label>Filter files<input id="source-search" type="search" placeholder="File name"></label><div id="source-files" class="source-files"></div></details>'+
      '<div class="grid source-columns spaced"><section class="analysis-block"><h2>Entry points</h2>' +
      list(report.entryPoints,'No supported entry points found.') + '</section><section class="analysis-block"><h2>Candidate effects</h2>' +
      list(report.effects,'No supported effects found.') + '</section></div><details class="detail-card spaced"><summary>Limits and unresolved dependencies</summary><ul class="source-node-list">' +
      report.unresolved.slice(0,18).map(node=>'<li>'+escape(node.name)+' · '+escape(node.reason)+'</li>').join('') +
      '</ul><p class="muted">These candidates come from static source. Runtime evidence requires a recorded execution.</p></details>' +
      '<details class="detail-card spaced" open><summary>Review draft workflow</summary><label for="draft-manifest">Editable manifest JSON</label>' +
      '<textarea id="draft-manifest" class="draft-json" rows="12" maxlength="500000"></textarea>' +
      '<div class="actions"><button id="confirm-draft">Confirm draft workflow</button><button id="download-draft" hidden>Download confirmed manifest</button></div>' +
      '<p id="draft-status" class="spaced" role="status"></p></details>'+
      '<details class="detail-card spaced"><summary>Attach offline OTLP evidence</summary><p class="muted">Reported spans can show an attempt. Durable results require an authoritative record.</p>'+
      '<label class="upload-target">OTLP JSON file <span class="muted">Choose or drop a JSON file, up to 1 MB</span><input id="otlp-file" type="file" accept=".json,application/json"></label>'+
      '<button id="attach-trace">Attach evidence</button><div id="otlp-result" class="spaced" role="status"></div></details>'+
      (report.transferGuide ? '<section class="panel inset-panel spaced"><h2>Compare library versions</h2><p class="guide-caption">'+
        escape(report.transferGuide.id)+' · Revision '+report.transferGuide.revision+'</p><blockquote>'+escape(report.transferGuide.passage)+'</blockquote>'+
        '<label class="check-inline"><input id="library-claim" type="checkbox"> Confirm this guidance claim for the reviewed map</label>'+
        '<div class="actions spaced"><button id="library-transfer" class="primary" disabled>Compare versions</button></div>'+
        '<p id="transfer-prerequisite" class="muted">Confirm the draft map and the library guidance claim.</p><div id="transfer-result" class="spaced" role="status"></div></section>' :
        '<p class="muted spaced">Version comparison requires a reviewed map with a bundled runtime and authoritative records.</p>')+'</div>';
    if (project==='cooked') {
      const history=async()=>{
        const data=await request('/guidance-reviews?project=cooked');
        if (!$('guidance-review-history')) return;
        $('guidance-review-history').innerHTML='<details><summary>Saved interpretation reviews</summary>'+(data.reviews.length ? '<ul>'+data.reviews.map((item,index)=>'<li>'+escape(item.interpretation)+' · '+escape(item.decision)+(item.stale?' · Stale source':'')+
          (!item.stale && ['confirm','edit'].includes(item.decision) ? ' <button type="button" data-edit-review="'+index+'">Edit interpretation</button>':'')+'</li>').join('')+'</ul>' : '<p>No saved reviews.</p>')+'</details>';
        for (const button of $('guidance-review-history').querySelectorAll('[data-edit-review]')) button.onclick=()=>{
          const item = data.reviews[Number(button.dataset.editReview)];
          editReview(item.candidate,item);
        };
      };
      const editReview = (candidate,previous) => {
        const source = candidate.source;
        const has503Source = candidate.text===cookedMessage && source.file==='src/app/api/pickup/route.ts' &&
          candidate.trigger==='Static error call with status 503';
        const existing = new Map((previous?.obligations ?? []).map(obligation=>[obligation.effect,obligation]));
        $('guidance-review').innerHTML = `<h3>${previous?'Edit interpretation':'Review interpretation'}</h3>
          <blockquote>${escape(candidate.text)}</blockquote>
          <dl class="guidance-facts">
            <div><dt>Source file and span</dt><dd><code>${escape(source.file)}:${source.startLine}:${source.startColumn}–${source.endLine}:${source.endColumn}</code></dd></div>
            ${Number.isInteger(source.startOffset) && Number.isInteger(source.endOffset) ? `<div><dt>Character offsets</dt><dd><code>${source.startOffset}–${source.endOffset}</code></dd></div>` : ''}
            <div><dt>File digest</dt><dd><code>${escape(source.digest)}</code></dd></div>
            <div><dt>Source revision digest</dt><dd><code>${escape(candidate.revision)}</code></dd></div>
            <div><dt>Inferred source trigger</dt><dd>${has503Source ? 'Unexpected pickup route failure (HTTP 503)' : escape(candidate.trigger)}</dd></div>
          </dl>
          <p class="muted">Static source candidate. Runtime display is unverified.</p>
          <label>Interpretation<textarea id="guidance-interpretation" maxlength="1000">${escape(previous?.interpretation ?? '')}</textarea></label>
          ${has503Source && state.cookedDemo && !previous ? '<button type="button" id="guidance-sample">Use sample interpretation</button>' : ''}
          ${has503Source ? `<fieldset class="guidance-scenario spaced"><legend>Separate reviewer-defined scenario</legend>
            <label>Retry scenario<select id="guidance-scenario"><option value="">Choose a scenario</option>
              <option value="${cookedScenario}"${previous?.scenario===cookedScenario?' selected':''}>${cookedScenarioLabels[cookedScenario]}</option>
              <option value="${cookedNativeScenario}"${previous?.scenario===cookedNativeScenario?' selected':''}>${cookedScenarioLabels[cookedNativeScenario]}</option></select></label>
            <p class="muted" id="guidance-scenario-help"></p>
            ${cookedEffects.map(([effect,label])=>{
              const current = existing.get(effect);
              return `<div class="guidance-obligation">
                <label class="check-inline"><input type="checkbox" id="guidance-use-${effect}"${current?' checked':''}> ${label}</label>
                <label>${label} predicate<select id="guidance-predicate-${effect}"${current?'':' disabled'}><option value="">Choose a predicate</option>${cookedPredicates.map(([id,name])=>'<option value="'+id+'"'+(current?.predicate===id?' selected':'')+'>'+name+'</option>').join('')}</select></label>
                <label>${label} count<input id="guidance-count-${effect}" type="number" min="0" max="100000" step="1" value="${current?.value ?? 1}"${!current||['exists','absent'].includes(current.predicate)?' disabled':''}></label></div>`;
            }).join('')}
            <p class="muted">Both measures use the terminal pickup orders. Held credits are derived from those orders.</p>
          </fieldset>` : ''}
          <div class="actions"><button id="guidance-confirm" class="primary"${has503Source?'':' disabled'}>${previous?'Save edited interpretation':'Confirm interpretation'}</button><button id="guidance-reject">Reject candidate</button><button id="guidance-defer">Defer review</button><button id="guidance-run" hidden>Continue to Cooked comparison</button></div>
          <p id="guidance-review-status" role="status"></p>`;
        const interpretation = $('guidance-interpretation');
        let savedReview;
        const predicateInputs = () => cookedEffects.filter(([effect])=>$('guidance-use-'+effect)?.checked).map(([effect,,unit])=>{
          const predicate = $('guidance-predicate-'+effect).value;
          const count = $('guidance-count-'+effect);
          return { id:'cooked-'+effect, semanticVersion:'v1', effect, predicate, value:count.disabled?0:count.valueAsNumber,
            unit, evidenceRequirements:['cooked-sqlite-v1'] };
        });
        const validate = () => {
          $('guidance-run').hidden = true;
          const obligations = predicateInputs();
          $('guidance-confirm').disabled = !interpretation.value.trim() || ![cookedScenario,cookedNativeScenario].includes($('guidance-scenario')?.value) ||
            !obligations.length || obligations.some(item=>!item.predicate || !Number.isInteger(item.value) || item.value<0 || item.value>100000);
        };
        if (has503Source) {
          for (const [effect] of cookedEffects) {
            const enabled = $('guidance-use-'+effect), predicate = $('guidance-predicate-'+effect), count = $('guidance-count-'+effect);
            enabled.onchange = predicate.onchange = () => {
              predicate.disabled = !enabled.checked;
              count.disabled = !enabled.checked || ['exists','absent'].includes(predicate.value);
              validate();
            };
            count.oninput = validate;
          }
          const scenario = $('guidance-scenario');
          const scenarioHelp = $('guidance-scenario-help');
          const sampleInterpretations = {
            [cookedScenario]: 'After a lost successful pickup response, retry once with the same request identity. Check for exactly one pickup ticket and one held meal-pass credit.',
            [cookedNativeScenario]: 'In the controlled native HTTP 503 case before persistence, retry once with the same request identity. Check for exactly one pickup ticket and one held meal-pass credit.',
          };
          const describeScenario = () => {
            scenarioHelp.textContent = !scenario.value ? 'Choose whether the first response was lost after success or the route returned a native failure before writing.' :
              scenario.value===cookedNativeScenario ?
              'The authentic route returned its native 503 before the write completed; the retry uses the same request identity. A validated capture checks durable ticket and held-credit readback.' :
              'The runner withholds a successful HTTP 200 to model a lost reply; the first request may already have committed. The source failure message is unverified in this scenario.';
          };
          scenario.onchange = () => {
            if (sampleInterpretations[scenario.value] && Object.values(sampleInterpretations).includes(interpretation.value)) {
              interpretation.value = sampleInterpretations[scenario.value];
            }
            describeScenario();
            validate();
          };
          describeScenario();
          const sample = $('guidance-sample');
          if (sample) sample.onclick = () => {
            scenario.value ||= cookedScenario;
            interpretation.value = sampleInterpretations[scenario.value];
            describeScenario();
            for (const [effect] of cookedEffects) {
              $('guidance-use-'+effect).checked = true;
              $('guidance-predicate-'+effect).value = 'eq';
              $('guidance-use-'+effect).onchange();
            }
            validate();
          };
        }
        interpretation.oninput = validate;
        validate();
        interpretation.focus({preventScroll:true});
        $('guidance-review').scrollIntoView({block:'start'});
        $('guidance-run').onclick = () => showCooked(savedReview.id);
        for (const [id,decision,label] of [['guidance-confirm',previous?'edit':'confirm',previous?'edited':'confirmed'],['guidance-reject','reject','rejected'],['guidance-defer','defer','deferred']]) action(id,async()=>{
          const confirmed = ['confirm','edit'].includes(decision);
          const obligations = confirmed ? predicateInputs().map(item=>{
            const old = existing.get(item.effect);
            const changed = old && (old.predicate!==item.predicate || old.value!==item.value || old.unit!==item.unit);
            return {...item,semanticVersion:changed?'v-'+uuid():old?.semanticVersion ?? item.semanticVersion};
          }) : [];
          const record = await request('/guidance-reviews',{project,candidate:{id:candidate.id,revision:candidate.revision},decision,
            interpretation:interpretation.value,scenario:confirmed?$('guidance-scenario').value:undefined,obligations});
          if (!interpretation.isConnected) return;
          savedReview = record;
          $('guidance-review-status').textContent='Review saved as '+label+'.';
          $('guidance-run').hidden = !confirmed;
          await history();
        });
      };
      for (const button of $('analysis-result').querySelectorAll('[data-guidance]')) button.onclick=()=>editReview(report.guidance[Number(button.dataset.guidance)]);
      await history();
    }
    const files = () => {
      const search = $('source-search').value.toLowerCase();
      const inventory = report.files.filter(file=>String(file.path ?? file.file).toLowerCase().includes(search));
      $('source-files').innerHTML = inventory.length ? inventory.map(file=>{
        const name = file.path ?? file.file;
        return '<details><summary>'+escape(name)+'</summary>'+
          list(report.components.filter(node=>node.source.file===name),'No inferred nodes for this file.')+'</details>';
      }).join('') : '<p>No matching files.</p>';
    };
    $('source-search').oninput = files;
    files();
    const upload = $('otlp-file');
    const target = upload.closest('.upload-target');
    for (const event of ['dragenter','dragover']) target.addEventListener(event,e=>{e.preventDefault();});
    target.addEventListener('drop',e=>{
      e.preventDefault();
      if (e.dataTransfer?.files.length) upload.files = e.dataTransfer.files;
    });
    action('attach-trace',async()=>{
      const file = $('otlp-file').files[0];
      if (!file || file.size>1_000_000) throw new Error('Select a local OTLP JSON file smaller than 1 MB.');
      const evidence = await request('/trace-import',{trace:await file.text()});
      if (!$('otlp-result')) return;
      $('otlp-result').innerHTML = '<p>'+evidence.spans.length+' reported spans · '+evidence.gaps.length+' gaps · Durable commit unknown</p>'+
        '<ul>'+evidence.spans.slice(0,12).map(span=>'<li>'+escape(span.id)+' · '+escape(span.status)+' · '+
          escape(span.completion)+(span.elapsedNs ? ' · '+escape(span.elapsedNs)+' ns' : '')+'</li>').join('')+'</ul>';
    });
    $('draft-manifest').value = JSON.stringify(report.manifest,null,2);
    let confirmed;
    const updateTransfer = () => {
      if (!$('library-transfer')) return;
      $('library-transfer').disabled = !confirmed || !$('library-claim').checked;
      $('transfer-prerequisite').textContent = !confirmed ? 'Confirm the draft map first.' :
        !$('library-claim').checked ? 'Confirm the library guidance claim.' : 'Ready to replay two bundled library builds with SQLite readback.';
    };
    $('draft-manifest').oninput = () => {
      confirmed = null;
      $('download-draft').hidden = true;
      $('draft-status').textContent = 'Draft edited. Confirm again to download.';
      updateTransfer();
    };
    action('confirm-draft', async () => {
      let draft;
      try { draft = JSON.parse($('draft-manifest').value); }
      catch { $('draft-status').textContent = 'Enter valid manifest JSON.'; return; }
      try {
        confirmed = await request('/source-analysis/confirm',{project,draft});
        $('draft-status').textContent = 'Manifest confirmed against the current source digest.';
        $('download-draft').hidden = false;
        updateTransfer();
      } catch (error) { $('draft-status').textContent = error.message; }
    });
    $('download-draft').onclick = () => {
      if (!confirmed) return;
      const url = URL.createObjectURL(new Blob([JSON.stringify(confirmed,null,2)],{type:'application/json'}));
      const link = document.createElement('a');
      link.href = url; link.download = project + '-workflow.json'; link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    if ($('library-transfer')) {
      $('library-claim').onchange = updateTransfer;
      action('library-transfer',async()=>{
        $('transfer-result').textContent = 'Running library retry cases…';
        try {
          const evidence = await request('/source-analysis/transfer',{project,confirmClaim:true,draft:JSON.parse($('draft-manifest').value)});
          if (!$('transfer-result')) return;
          const a = evidence.baseline.cases.find(item=>item.schedule==='saved');
          const b = evidence.candidate.cases.find(item=>item.schedule==='saved');
          $('transfer-result').innerHTML = '<h3>'+escape(evidence.finding)+'</h3><p>'+escape(evidence.evidence)+'</p>'+
            '<p>'+escape(evidence.baseline.build)+' · '+a.counts.reservation+' reservation / '+a.counts.pickup+' pickup notice</p>'+
            '<p>'+escape(evidence.candidate.build)+' · '+b.counts.reservation+' reservation / '+b.counts.pickup+' pickup notices</p>'+
            '<ul>'+evidence.clauses.map(clause=>'<li>'+escape(clause.text)+' · '+escape(clause.status)+'</li>').join('')+'</ul>'+
            '<p class="muted">Reported spans without ledger readback · '+escape(evidence.sourceOnly)+'</p>';
        } catch(error) {
          if ($('transfer-result')) $('transfer-result').textContent = error.message;
        }
      });
      updateTransfer();
    }
  });
  if (selectedProject) {
    $('analysis-project').value = selectedProject;
    window.scrollTo(0,0);
    $('analyse').click();
  }
}
async function showCases() {
  stop();
  state.resizeObserver?.disconnect();
  state.view = 'cases';
  const epoch = state.epoch;
  let latestCaseRequest = 0;
  const student = state.role === 'student';
  const { cases } = await request('/cases');
  if (state.epoch!==epoch || state.view!=='cases') return;
  $('workspace').innerHTML = viewHeader('cases', student ? 'Do I have a place?' : 'Individual cases',
    student ? 'Registration status' : `Case workspace · ${roleNames[state.role] ?? 'Reviewer'}`, { nav: !student, guided: !student }) +
    (student ? `<section class="panel student-panel">
      <p class="muted student-lede">Observation at the time of the timeout. This view only shows the status of your own request.</p>
      <div class="actions spaced"><button id="new-case" class="primary">Simulate a registration timeout</button><button id="reset-case" class="quiet">Reset account data</button></div>
      <div id="case-result" class="student-result spaced" aria-live="polite">${cases.length ? '' : 'No registration cases are available.'}</div>
    </section>` : `<div class="case-layout">
      <aside class="panel case-sidebar" aria-label="Registration cases">
        <div class="card-heading"><p class="eyebrow">Queue</p><h2>Registrations</h2></div>
        <div id="case-list" class="case-list"></div>
        ${cases.length ? '' : '<p class="muted">No registration cases are available.</p>'}
        <button id="reset-case" class="quiet spaced">Reset account data</button>
      </aside>
      <section class="panel case-panel" aria-label="Case investigation">
        <div id="case-result" class="case-result" aria-live="polite"><div class="case-heading"><p class="eyebrow">Individual case</p><h2>${cases.length ? 'Select a registration to inspect the timeout guidance.' : 'No registration cases are available.'}</h2><p class="muted">Choose a registration from the queue to see advice, costed checks and autonomous investigation.</p></div></div>
      </section>
    </div>`);
  bindWorkspaceChrome('cases');
  action('reset-case', async () => { await request('/reset', {}); clear(); });
  if (!student) for (const [index, entry] of cases.entries()) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'case-item';
    button.textContent = 'Registration ' + (index + 1);
    button.onclick = () => openCase(entry.ref,'status').catch(error => { $('error').textContent = error.message; });
    $('case-list').append(button);
  }
  if (student) action('new-case', async () => {
    const entry = await request('/cases', {});
    await showCases();
    await openCase(entry.ref, 'status');
  });
  async function openCase(ref, question) {
    const requestNumber = ++latestCaseRequest;
    const result = await request('/cases/' + ref + '?question=' + question);
    if (requestNumber!==latestCaseRequest || state.epoch!==epoch || state.view!=='cases') return;
    if (student) {
      $('case-result').innerHTML = '<div class="student-status">' + escape(result.message.includes('Please wait')
        ? 'We can’t confirm your place yet. The first request may still finish. '+result.message : result.message) + '</div>';
      return;
    }
    const factsMarkup = state => `<div><dt>Unresolved</dt><dd>Possibilities: ${state.alternatives.map(escape).join(', ')}</dd></div>
            <div><dt>Plan</dt><dd>${escape(state.plan.reason)}${state.plan.checks.length ? ' · Total cost ' + state.plan.cost : ''}</dd></div>`;
    const observationsMarkup = list => list.length ? '<ul class="observation-list">' + list.map(o => '<li><span class="observation-name">' + escape(o.check) + '</span><span class="observation-state">' +
      (o.state === 'Unavailable' ? 'unavailable' : o.value ? 'present' : 'absent') + '</span><small>' + escape(o.source) + '</small></li>').join('') + '</ul>'
      : '<p class="muted observation-empty">No recorded snapshot readings yet. Run an evidence check to add one.</p>';
    $('case-result').innerHTML = `<div class="case-head">
        <div><p class="eyebrow">Timeout guidance</p><h2>What can we tell this student?</h2></div>
        <label>Question<select id="question"><option value="status">Current registration status</option><option value="eventualJobs">Jobs after one successful retry</option></select></label>
      </div>
      <div class="case-grid">
        <div class="case-main">
          <blockquote class="advice">${escape(result.advice)}</blockquote>
          <dl class="case-facts" id="case-facts">${factsMarkup(result)}</dl>
          <div class="actions"><button id="investigate" class="primary">Investigate</button><button id="cancel-investigation" hidden>Cancel investigation</button></div>
          <div id="investigation-status" class="investigation-status" role="status"></div>
          <details class="detail-card spaced"><summary>Saved investigations</summary><div id="saved-investigations" class="saved-list spaced"></div></details>
        </div>
        <div class="case-side">
          <section class="plan-box"><p class="guide-caption">Minimum-cost planner</p><h3>Evidence checks</h3>
            <div id="case-checks" class="check-list"></div>
            ${result.plan.checks.length ? '' : '<p class="muted checks-empty">No further checks can distinguish these outcomes.</p>'}
            <p class="muted">Cost is charged only when an investigation or check actually runs.</p>
          </section>
          <section class="plan-box"><p class="guide-caption">Recorded observations</p><h3>Timeout snapshot</h3>
            <div id="case-observations">${observationsMarkup(result.observations)}</div>
          </section>
        </div>
      </div>`;
    $('question').value = question;
    const renderInvestigation = (target,run) => {
      const kindLabels = {question:'Question',plan:'Plan',check:'Check',observation:'Observation',alternatives:'Alternatives',stop:'Stop'};
      const running = run.status === 'running';
      target.innerHTML = `<div class="investigation-card${running ? ' running' : ''}">
        <div class="investigation-top"><div><p class="guide-caption">Autonomous investigation</p><h3>${running ? 'In progress' : 'Investigation trace'}</h3></div>
          <p class="investigation-cost">Forecast cost ${escape(String(run.forecast))} · Actual cost ${escape(String(run.cost))}</p></div>
        <ol class="investigation-events">${run.events.map(event=>'<li class="event-item kind-' + escape(event.kind ?? 'event') + '"><span class="attempt-badge">' +
          escape(kindLabels[event.kind] ?? event.kind ?? 'Event') + '</span><div><p>' + escape(event.message) + '</p>' +
          ((event.cost || event.source) ? '<p class="muted event-meta">' + (event.cost ? 'Cost ' + escape(String(event.cost)) : '') +
            (event.cost && event.source ? ' · ' : '') + (event.source ? escape(event.source) : '') + '</p>' : '') + '</div></li>').join('')}</ol>
        ${running ? '<p class="stop-state running"><span class="pulse-dot" aria-hidden="true"></span>' + escape(run.reason || 'Investigation in progress') + '</p>'
          : '<p class="stop-state">' + escape(run.status === 'complete' ? 'Stopped · ' + run.reason : (run.reason || 'Investigation unavailable')) + '</p>'}
      </div>`;
    };
    const loadSaved = async () => {
      const result = await request('/cases/'+ref+'/investigations');
      const target = $('saved-investigations');
      if (!target || state.epoch!==epoch) return;
      target.replaceChildren();
      if (!result.investigations.length) { target.textContent='No saved investigations.'; return; }
      for (const saved of result.investigations) {
        const button=document.createElement('button'); button.type = 'button'; button.className = 'saved-investigation';
        button.textContent = (saved.question === 'status' ? 'Registration status' : 'Future jobs')+' · '+saved.reason;
        button.onclick = () => renderInvestigation($('investigation-status'),saved);
        target.append(button);
      }
    };
    $('saved-investigations').parentElement.ontoggle = event => {
      if (event.currentTarget.open) void loadSaved().catch(error=>{ $('error').textContent=error.message; });
    };
    let currentInvestigation = null;
    $('cancel-investigation').onclick = async () => {
      if (currentInvestigation) await request('/investigations/'+currentInvestigation+'/cancel',{});
    };
    action('investigate',async()=>{
      const target = $('investigation-status');
      const started = await request('/investigations',{case:ref,question,cutoff:result.cutoff,key:uuid()});
      currentInvestigation = started.id;
      $('cancel-investigation').hidden = false;
      let run;
      do {
        run = await request('/investigations/'+started.id);
        if (!target.isConnected || state.epoch!==epoch) return;
        renderInvestigation(target,run);
        if (run.status==='running') await new Promise(resolve=>setTimeout(resolve,100));
      } while(run.status==='running');
      if ($('cancel-investigation')) $('cancel-investigation').hidden = true;
      try {
        const fresh = await request('/cases/' + ref + '?question=' + question);
        if (requestNumber===latestCaseRequest && target.isConnected && state.epoch===epoch && state.view==='cases') {
          $('case-facts').innerHTML = factsMarkup(fresh);
          $('case-observations').innerHTML = observationsMarkup(fresh.observations);
        }
      } catch { /* Summary refresh is best-effort; the investigation trace remains authoritative. */ }
    });
    $('question').onchange = () => openCase(ref,$('question').value).catch(error => { $('error').textContent = error.message; });
    result.plan.checks.forEach(check => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'check-button';
      button.textContent = 'Check ' + check.id + ' · ' + check.cost;
      button.onclick = async () => {
        try {
          await request('/checks', { case: ref, question, check: check.id, cutoff: result.cutoff, key: uuid() });
          if (requestNumber===latestCaseRequest && button.isConnected) await openCase(ref,question);
        } catch (error) { $('error').textContent = error.message; }
      };
      $('case-checks').append(button);
    });
  }
}
async function enterWorkspace(account, guided = false) {
  clear();
  const session = await request('/sessions', { account });
  $('workspace').hidden = false;
  $('login').hidden = true;
  $('workspace-link').textContent = 'Workspace';
  state.role = session.role;
  state.mode = session.mode ?? 'operator';
  if (session.role === 'student') await showCases();
  else {
    state.data = await request('/workspace');
    if (guided) demo = {step:0,paused:false};
    render();
  }
}
action('enter', async () => enterWorkspace($('account').value));
$('account').addEventListener('change', updateAccountHint);
updateAccountHint();
async function startWorkshopDemo() {
  state.workflow = 'workshop';
  await enterWorkspace('engineer',true);
  window.scrollTo(0,0);
  $('register').focus({preventScroll:true});
}
action('run-demo', startWorkshopDemo);
if ($('demo-workshop')) action('demo-workshop', startWorkshopDemo);

let activePreset;
async function runPreset(baseline, candidate, withhold = false) {
  activePreset?.abort();
  const controller = new AbortController();
  activePreset = controller;
  $('login').hidden = true;
  $('workspace').hidden = true;
  showOpening(true);
  const panel = $('preset-result');
  panel.hidden = false;
  panel.setAttribute('aria-busy', 'true');
  panel.innerHTML = '<p role="status">Running the Workshop retry…</p>';
  const controls = $('controls');
  controls.after(panel);
  panel.scrollIntoView({ block: 'nearest' });
  try {
    const response = await fetch('/demo/workshop-comparison', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseline, candidate, withhold }),
      signal: controller.signal
    });
    if (activePreset !== controller) return;
    if (!response.ok) throw new Error('Comparison could not finish. Select a control to retry.');
    const result = await response.json();
    if (activePreset !== controller) return;
    const { releases, executed, comparison } = result;
    if (executed.baseline !== baseline || executed.candidate !== candidate || executed.withhold !== withhold)
      throw new Error('The returned comparison scope differs from the requested control.');
    const counts = release => release.counts === null ? 'Readback withheld' :
      escape(String(release.counts.booking)) + ' booking · ' + escape(String(release.counts.job)) + ' queued confirmation job(s)';
    panel.innerHTML = '<h2>' + escape(comparison.finding) + '</h2>' +
      '<p>' + releases.map(r => escape(r.build) + ' · ' + escape(r.retry.screen)).join(' | ') + '</p>' +
      '<ul>' + releases.map(r => '<li><strong>' + escape(r.build) + '</strong> · ' + counts(r) + '</li>').join('') + '</ul>' +
      '<p>' + (withhold ? 'The durable readback was withheld. The response cannot establish whether work was duplicated.' : 'Queue counts establish queued work. Delivery remains unknown.') + '</p>' +
      '<details><summary>Open evidence</summary><ul>' + releases.map(r => '<li><strong>' + escape(r.build) + '</strong> · ' +
        r.result.clauses.map(clause => escape(clause.text) + ' · ' + escape(clause.status)).join(' | ') + '</li>').join('') + '</ul></details>';
  } catch (error) {
    if (activePreset === controller) panel.innerHTML = '<p role="alert">' + escape(error.message) + '</p>';
  } finally {
    if (activePreset === controller) panel.removeAttribute('aria-busy');
  }
}
action('ctrl-run-ab', () => runPreset('A', 'B'));
action('ctrl-run-aa', () => runPreset('A', 'A'));
action('ctrl-run-ba', () => runPreset('B', 'A'));
action('ctrl-run-withhold', () => runPreset('A', 'B', true));
async function showRecordedCookedDemo() {
  const { recorded, label, sourceRevision, examples, workspaceMode } = await request('/demo/cooked-recorded');
  if (!recorded || !Array.isArray(examples)) throw new Error('The recorded Cooked demo is unavailable.');
  showOpening(false);
  $('login').hidden = true;
  $('workspace').hidden = false;
  $('workspace-link').textContent = 'Open workspace';
  $('workspace').innerHTML = `<section class="recorded-gallery">
    <header class="view-head area-head">
      <div class="view-title"><p class="eyebrow">Recorded evidence · ${escape(label)}</p><h1>Cooked pickup: native 503 and retry</h1></div>
      <div class="view-tools"><button type="button" id="recorded-back" class="quiet">Back to overview</button><button type="button" id="recorded-open-workspace" class="primary">${workspaceMode === 'judge' ? 'Run the Workshop demo' : 'Open local workspace'}</button></div>
    </header>
    <section class="recorded-notice" role="note" aria-label="Recording details">
      <strong>Recorded browser capture · authentic Cooked revision ${escape(sourceRevision)}</strong>
      <p>Captured with a synthetic device on December 28, 2026. This replay is historical evidence, not a live application session.</p>
    </section>
    <article class="panel recorded-card">
      <p class="eyebrow">Authentic Cooked browser capture</p><h2>Native HTTP 503 · same request retry</h2>
      <div class="recorded-images" aria-label="Recorded browser screenshots">
        <figure><img src="/demo/release/browser/01-pass-ready.png" alt="Recorded Cooked demo with a synthetic meal pass activated"><figcaption>Pass ready</figcaption></figure>
        <figure><img src="/demo/release/browser/02-native-503-alert.png" alt="The authentic pickup interface showing its native service unavailable alert"><figcaption>Native 503 alert</figcaption></figure>
        <figure><img src="/demo/release/browser/03-retry-confirmed.png" alt="The authentic pickup interface confirming the retry"><figcaption>Same request retried</figcaption></figure>
      </div>
    </article>
    <div class="recorded-grid">${examples.map(example=>`<article class="panel recorded-card">
      <p class="eyebrow">${escape(example.id)}</p><h2>${escape(example.title)}</h2><p class="muted">${escape(example.finding)}</p>
      <p>${escape(example.summary)}</p>
      <ol class="recorded-steps">${example.steps.map(step=>`<li><strong>${escape(step.label)}</strong><span>${escape(step.detail)}</span></li>`).join('')}</ol>
    </article>`).join('')}</div>
    <p class="muted recorded-limit">Observed in this capture: HTTP 503, then HTTP 200 with the same request ID and body; the post-error readback had no ticket, and the retry readback had one confirmed ticket and one held credit.</p>
  </section>`;
  $('recorded-back').onclick = () => { $('workspace').hidden = true; showOpening(true); };
  $('recorded-open-workspace').onclick = () => {
    $('workspace').hidden = true;
    if (workspaceMode === 'judge') { void startWorkshopDemo(); return; }
    $('login').hidden = false;
    $('account').focus();
  };
}
if ($('demo-recorded')) action('demo-recorded', showRecordedCookedDemo);
for (const path of ['cooked','incomplete','investigation']) {
  if (!$('demo-'+path)) continue;
  action('demo-'+path, async () => {
    await enterWorkspace('engineer');
    if (state.mode === 'judge') return;
    state.cookedDemo = path;
    await showCooked();
    $('cooked-source')?.focus({preventScroll:true});
  });
}
$('workspace-link').onclick = () => {
  if (state.role) {
    if (state.role === 'student') void showCases();
    else if (state.view!=='compare') render();
    return;
  }
  showOpening(false);
  $('login').hidden = false;
  $('account').focus();
};
window.addEventListener('pagehide', clear);
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});

// Build 66 command palette (Cmd+K / Ctrl+K): search across demo actions,
// workspace sections and docs. No backend, no fabricated integrations.
(function installCommandPalette(){
  const palette = document.createElement('div');
  palette.id = 'command-palette';
  palette.hidden = true;
  palette.setAttribute('role','dialog');
  palette.setAttribute('aria-modal','true');
  palette.setAttribute('aria-label','Command palette');
  palette.innerHTML = `
    <div class="palette-backdrop"></div>
    <div class="palette-panel">
      <div class="palette-head">
        <span class="palette-eyebrow">Command palette</span>
        <input id="palette-input" type="search" placeholder="Run demo, open workspace, controls…" autocomplete="off" autocapitalize="off" spellcheck="false"/>
        <button type="button" id="palette-close" class="palette-close">✕</button>
      </div>
      <div id="palette-list" class="palette-list" role="listbox"></div>
      <div class="palette-foot">⌘K / Ctrl+K to open · Esc to close · arrow keys to navigate · Enter to run</div>
    </div>`;
  document.body.appendChild(palette);

  const input = $('palette-input');
  const list = $('palette-list');
  const close = $('palette-close');
  const backdrop = palette.querySelector('.palette-backdrop');
  let items = [];
  let active = -1;

  const commands = [
    { id:'run-demo', title:'Run the demo', subtitle:'Workshop registration regression (A → B)', run:()=>void startWorkshopDemo().catch(error=>{$('error').textContent=error.message;}) },
    { id:'ctrl-aa', title:'A → A control', subtitle:'Negative control — no alert in the tested scope', run:()=>void runPreset('A','A') },
    { id:'ctrl-withhold', title:'Withhold trusted readback', subtitle:'Unresolved — missing evidence stops a safe verdict', run:()=>void runPreset('A','B',true) },
    { id:'ctrl-ba', title:'B → A possible fix', subtitle:'Possible fix in the tested cases', run:()=>void runPreset('B','A') },
    { id:'open-workspace', title:'Open workspace', subtitle:'Sign in and inspect the release workspace', run:()=>{ if($('workspace-link')) $('workspace-link').click(); } },
    { id:'view-cooked', title:'Cooked pickup recording', subtitle:'Recorded browser capture of a native 503 and retry', run:()=>{ if($('demo-recorded')) $('demo-recorded').click(); } },
    { id:'view-investigation', title:'Autonomous investigation', subtitle:'Run a costed, bounded Cooked investigation', run:()=>{ if($('demo-investigation')) $('demo-investigation').click(); } },
    { id:'view-incomplete', title:'Incomplete evidence', subtitle:'Explore the withheld-readback path', run:()=>{ if($('demo-incomplete')) $('demo-incomplete').click(); } },
  ];

  function render(filter=''){
    const q = filter.toLowerCase();
    list.innerHTML='';
    items = commands.filter(c=>c.title.toLowerCase().includes(q)||c.subtitle.toLowerCase().includes(q));
    const matched = items;
    matched.forEach((c,i)=>{
      const b=document.createElement('button');
      b.type='button'; b.role='option'; b.id='palette-item-'+i;
      b.className='palette-item'+(i===active?' palette-item-active':'');
      b.innerHTML='<div class="palette-item-main"><div class="palette-item-title">'+escape(c.title)+'</div><div class="palette-item-sub">'+escape(c.subtitle)+'</div></div>';
      b.onclick=()=>{ c.run(); hide(); };
      list.appendChild(b);
    });
    if(matched.length===0){ const e=document.createElement('div'); e.className='palette-empty'; e.textContent='No matching commands.'; list.appendChild(e); }
  }
  function show(){ palette.hidden=false; input.value=''; active=-1; render(); input.focus(); document.addEventListener('keydown',paletteKeydown); }
  function hide(){ palette.hidden=true; active=-1; list.innerHTML=''; document.removeEventListener('keydown',paletteKeydown); }
  function paletteKeydown(e){
    if(e.key==='Escape'){ hide(); return; }
    if(e.key==='ArrowDown'){ e.preventDefault(); active=Math.min(active+1,items.length-1); render(input.value); }
    else if(e.key==='ArrowUp'){ e.preventDefault(); active=Math.max(active-1,-1); render(input.value); }
    else if(e.key==='Enter'){ e.preventDefault(); if(items[active]){ items[active].run(); hide(); } }
  }
  items=commands;
  document.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){ e.preventDefault(); if(palette.hidden) show(); else hide(); }
  });
  close.onclick=hide; backdrop.onclick=hide;
  input.oninput=(e)=>{active=-1;render(e.target.value);};
})();

const openingStage = document.querySelector('.retry-stage');
const openingMotion = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
const resetDepth = () => {
  openingStage.style.removeProperty('--depth-x');
  openingStage.style.removeProperty('--depth-y');
};
openingStage.addEventListener('pointermove',event=>{
  if (!openingMotion.matches || event.pointerType!=='mouse') return;
  const box = openingStage.getBoundingClientRect();
  openingStage.style.setProperty('--depth-x',4*(2*(event.clientX-box.left)/box.width-1)+'px');
  openingStage.style.setProperty('--depth-y',3*(2*(event.clientY-box.top)/box.height-1)+'px');
});
openingStage.addEventListener('pointerleave',resetDepth);
openingMotion.addEventListener('change',resetDepth);
new IntersectionObserver(([entry])=>{if(!entry.isIntersecting)resetDepth();}).observe(openingStage);

// Build 66 · online/offline state handling
function updateOnlineIndicator() {
  const indicator = document.getElementById('online-indicator');
  if (!indicator) return;
  indicator.textContent = state.online ? 'Online' : 'Offline — cached results only';
  indicator.className = state.online ? 'online-ok' : 'online-off';
}
window.addEventListener('online', () => { state.online = true; updateOnlineIndicator(); });
window.addEventListener('offline', () => {
  state.online = false;
  updateOnlineIndicator();
  activePreset?.abort();
  activePreset = undefined;
  const result = $('preset-result');
  if (result && !result.hidden) {
    result.removeAttribute('aria-busy');
    result.innerHTML = '<p role="status">Connection interrupted. Choose the same comparison after reconnecting.</p>';
  }
});

// Build 66 · loading state wrapper for async operations
async function withLoading(promise) {
  state.loading = true;
  try { return await promise; } finally { state.loading = false; }
}
window.withLoading = withLoading;
