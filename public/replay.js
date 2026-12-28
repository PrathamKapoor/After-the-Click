export const html = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const effectOperation = new Set(['Committed','Reused durable record']);

export function clauseMarkup(guide, failed) {
  let offset = 0;
  const spans = [];
  for (const clause of [...failed].sort((a,b)=>a.start-b.start)) {
    if (!Number.isInteger(clause.start) || !Number.isInteger(clause.end) || clause.start < offset ||
      guide.text.slice(clause.start,clause.end) !== clause.text) continue;
    spans.push(html(guide.text.slice(offset,clause.start))+'<mark><button type="button" class="clause-button" data-effect="'+
      html(clause.effect)+'">'+html(clause.text)+'</button></mark>');
    offset = clause.end;
  }
  return spans.join('')+html(guide.text.slice(offset));
}

export function buildGraph(root, effects, releases, onEvent) {
  const stages = [
    ['portal','Portal'],['endpoint','HTTP endpoint'],['handler','Handler'],
    ...effects.map(effect=>[effect.id,effect.label])
  ];
  root.innerHTML = '<svg class="stage-grid" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">' +
    '<path d="M 7 23 H 92" data-path="0"/><path d="M 7 74 H 92" data-path="1"/></svg>' +
    '<div class="release-lane stage-labels" aria-hidden="true"><span></span>'+stages.map(([,name])=>'<span>'+html(name)+'</span>').join('')+'</div>' +
    releases.map((release,side)=>'<section class="release-lane" aria-label="'+(side ? 'Candidate' : 'Baseline')+' '+html(release)+'">'+
      '<strong class="release-name">'+html(release)+'</strong>'+stages.map(([key,name])=>'<button type="button" class="stage-node" data-stage="'+
      html(key)+'" data-side="'+side+'" aria-label="'+(side ? '' : 'Baseline ')+html(name)+'"></button>').join('')+'</section>').join('');
  const nodes = [...root.querySelectorAll('[data-stage]')];
  const paths = [...root.querySelectorAll('[data-path]')];
  const selected = new Map();
  for (const node of nodes) node.addEventListener('click',()=>onEvent(Number(node.dataset.side),selected.get(node),node));
  return (rows,step,failedEffects) => {
    const seen = [new Map(),new Map()];
    const recordIds = [new Map(),new Map()];
    for (let i=0;i<=step;i++) {
      for (const [side,key] of [[0,'left'],[1,'right']]) {
        const event = rows[i]?.[key];
        if (!event) continue;
        seen[side].set(event.component,event);
        if (event.record && effectOperation.has(event.operation)) {
          if (!recordIds[side].has(event.component)) recordIds[side].set(event.component,new Set());
          recordIds[side].get(event.component).add(event.record);
        }
      }
    }
    for (const node of nodes) {
      const side = Number(node.dataset.side), stage = node.dataset.stage;
      const event = seen[side].get(stage);
      const count = recordIds[side].get(stage)?.size ?? 0;
      const active = rows[step]?.[side?'right':'left']?.component === stage;
      const baselineCount = recordIds[0].get(stage)?.size ?? 0;
      const divergence = side===1 && count>baselineCount && count>1 && failedEffects.has(stage);
      node.classList.toggle('observed',Boolean(event));
      node.classList.toggle('active',active);
      node.classList.toggle('effect-change',divergence);
      selected.set(node,event);
      let label = 'Unknown';
      if (event) {
        if (event.record) label = (event.operation==='Reused durable record' ? 'Reused' : 'Committed')+' · '+count;
        else if (stage==='portal') label = event.operation.includes('200')?'Processed':event.operation.includes('504')?'Timed out':'Observed';
        else label = 'Observed';
      }
      const contents = divergence ? label+' ••' : label;
      if (node.textContent!==contents) node.textContent=contents;
    }
    for (const [side,path] of paths.entries()) {
      const complete = stages.every(([stage])=>seen[side].has(stage));
      path.classList.toggle('active-path',complete);
      path.classList.toggle('gap-path',false);
      path.style.opacity = complete ? '1' : '0';
    }
  };
}

export function outcomeRows(manifest, left, right, failedEffects) {
  return [['Portal result',left?.screen ?? 'Unknown',right?.screen ?? 'Unknown',false],
    ...manifest.effects.map(effect=>[effect.label,left?.counts[effect.id] ?? 'Unknown',right?.counts[effect.id] ?? 'Unknown',
      failedEffects.has(effect.id)]),
    ['Delivery',left?.delivery ?? 'Unknown',right?.delivery ?? 'Unknown',false]];
}
