/* ============================================================================
   After the Click · Build 66 · Flagship Behavioral Git Diff
   ============================================================================ */

import {useState} from 'react';

function Arrow(){return <span style={{display:'inline-block',width:'12px',height:'12px',borderTop:'2px solid currentColor',borderRight:'2px solid currentColor',transform:'rotate(45deg)',marginLeft:'4px'}}/>;}

const transitions = {
  newly_contradicted: 'New regressions',
  still_contradicted: 'Existing failures',
  newly_supported: 'Newly supported',
  unchanged_supported: 'Unchanged support',
  unresolved: 'Unresolved',
  applicability_changed: 'Scope changed',
  possible_fix: 'Possible repairs'
} as const;
type Transition = keyof typeof transitions;
const pageSize = 15;

type TransitionRow = {
  obligationId:string;
  kind:string;
  title:string;
  referenceState:string|null;
  candidateState:string|null;
  transition:string;
  ambiguity?:string|null;
  logicalEffectId?:string|null;
  version?:number;
  referenceEvidence?:{rows:number|null;complete:boolean|null}|null;
  candidateEvidence?:{rows:number|null;complete:boolean|null}|null;
};

type ReleaseComparison = {
  referenceDigest:string;
  candidateDigest:string;
  coverage:{applicable:number;matched:number;coverageRatio:number};
  comparability:{comparable:boolean;reason:string|null};
  rows:TransitionRow[];
  summary:Record<string,number>;
};

function toneColor(transition:string|null){
  switch(transition){
    case 'newly_contradicted': return {color:'#ff9e88',bg:'#4a2022',border:'#6a373b'};
    case 'still_contradicted': return {color:'#ff9e88',bg:'#3a191d',border:'#6a373b'};
    case 'possible_fix': return {color:'#b4e6a8',bg:'#13231c',border:'#55764a'};
    case 'unchanged_supported': return {color:'#a3e3ad',bg:'#13231c',border:'#2e5545'};
    case 'newly_supported': return {color:'#a3e3ad',bg:'#13231c',border:'#2e5545'};
    case 'applicability_changed': return {color:'#f4cc76',bg:'#2a2214',border:'#5c4a27'};
    case 'unresolved': return {color:'#a0b7b1',bg:'#182524',border:'#38504b'};
    default: return {color:'#8da59e',bg:'#182524',border:'#38504b'};
  }
}

function transitionLabel(t:string){
  const m:{[k:string]:string}={
    newly_supported:'Newly supported',
    newly_contradicted:'Newly contradicted (regression)',
    still_contradicted:'Still contradicted',
    possible_fix:'Possible fix in tested cases',
    unresolved:'Unresolved - missing evidence',
    applicability_changed:'Applicability changed',
    unchanged_supported:'Unchanged - supported'
  };
  return m[t]??t;
}

function EvidencePill({rows,complete}:{rows:number|null;complete:boolean|null}){
  if(rows===null)return <span className="evidence-pill evidence-unknown">No evidence</span>;
  if(complete===false)return <span className="evidence-pill evidence-partial">Partial ({rows} rows)</span>;
  if(complete===true&&rows===0)return <span className="evidence-pill evidence-empty">Empty read</span>;
  if(complete===true)return <span className="evidence-pill evidence-complete">Complete ({rows} rows)</span>;
  return <span className="evidence-pill evidence-unknown">Unknown</span>;
}

export default function BehavioralDiff({
  comparison,
  onSelectObligation,
}:{comparison:ReleaseComparison|null;onSelectObligation?:(id:string)=>void}){
  const [filter,setFilter]=useState<Transition|'all'>('all');
  const [page,setPage]=useState(0);
  const ref=comparison??{referenceDigest:'',candidateDigest:'',coverage:{applicable:0,matched:0,coverageRatio:0},comparability:{comparable:false,reason:'No data'},rows:[],summary:{}};
  const allRows=ref.rows;
  const filtered=filter==='all'?allRows:allRows.filter(row=>row.transition===filter);
  const currentPage=Math.min(page,Math.max(0,Math.ceil(filtered.length/pageSize)-1));
  const categories=Object.entries(transitions) as [Transition,string][];
  const count=(type:Transition)=>(ref.summary as Record<string,number>)[type]??0;
  function choose(value:Transition|'all') {
    setFilter(value);
    setPage(0);
  }

  const comparable=ref.comparability.comparable;

  return (
    <section className="section-block behavioral-diff" aria-labelledby="behavioral-diff-heading">
      <header className="section-heading">
        <div>
          <div className="overline">04 / Behavioral Git Diff</div>
          <h1 id="behavioral-diff-heading" tabIndex={-1}>Release behavior comparison</h1>
        </div>
        <p>Every row opens a filtered investigation. Before/after comparisons show actual quantities,
        evidence references, business impact, and source context. Ambiguous identity mappings require
        explicit review - they are never silently matched.</p>
      </header>

      {/* Coverage banner */}
      <div className="diff-coverage">
        <div className="coverage-item">
          <span className="coverage-label">Reference</span>
          <span className="coverage-value">{ref.referenceDigest.slice(0,12)}</span>
        </div>
        <div className="coverage-item">
          <span className="coverage-label">Candidate</span>
          <span className="coverage-value">{ref.candidateDigest.slice(0,12)}</span>
        </div>
        <div className="coverage-item">
          <span className="coverage-label">Coverage</span>
          <span className="coverage-value">{ref.coverage.matched + ' / ' + ref.coverage.applicable + ' reference rules matched'}</span>
        </div>
        <div className="coverage-item">
          <span className="coverage-label">Comparable</span>
          <span className={`coverage-value ${comparable?'coverage-yes':'coverage-no'}`}>
            {comparable?'Yes':'No - '+(ref.comparability.reason||'unknown')}
          </span>
        </div>
      </div>

      {!comparable && <p role="status">{ref.comparability.reason ?? 'Evidence is insufficient for this comparison.'}</p>}
      <div className="diff-metrics">
        {categories.map(([key,label])=><div className="metric-card" key={key}>
          <span className="metric-label">{label}</span><span className="metric-value">{count(key)}</span>
        </div>)}
      </div>
      <div className="diff-filters" role="group" aria-label="Filter behaviors">
        <button type="button" className="diff-filter" aria-pressed={filter==='all'} onClick={()=>choose('all')}>All ({allRows.length})</button>
        {categories.map(([key,label])=><button type="button" className="diff-filter" key={key}
          aria-pressed={filter===key} onClick={()=>choose(key)}>{label} ({count(key)})</button>)}
      </div>

      {/* Rows */}
      <div className="diff-table-wrap">
        <table className="diff-table">
          <thead>
            <tr>
              <th scope="col">Behavior / Rule</th>
              <th scope="col">Reference</th>
              <th scope="col">Candidate</th>
              <th scope="col">Transition</th>
              <th scope="col">Evidence</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length===0&&(
              <tr><td colSpan={6} className="diff-empty">No behaviors match the selected filter.</td></tr>
            )}
            {filtered.slice(currentPage*pageSize,(currentPage+1)*pageSize).map(row=>{
              const t=toneColor(row.transition);
              return (
                <tr key={row.obligationId} className={`diff-row diff-${row.transition}`}>
                  <td className="diff-cell-behavior">
                    <div className="behavior-title">{row.title}</div>
                    <div className="behavior-meta">
                      <span className="behavior-kind">{row.kind}</span>
                      {row.logicalEffectId&&<span className="behavior-identity">{row.logicalEffectId.slice(0,8)} v{row.version}</span>}
                    </div>
                  </td>
                  <td className="diff-cell-state">
                    <span className={`state-badge ${row.referenceState?row.referenceState:'unknown'}`}>
                      {row.referenceState??'—'}
                    </span>
                    {row.referenceEvidence&&<EvidencePill rows={row.referenceEvidence.rows} complete={row.referenceEvidence.complete}/>}
                  </td>
                  <td className="diff-cell-state">
                    <span className={`state-badge ${row.candidateState?row.candidateState:'unknown'}`}>
                      {row.candidateState??'—'}
                    </span>
                    {row.candidateEvidence&&<EvidencePill rows={row.candidateEvidence.rows} complete={row.candidateEvidence.complete}/>}
                  </td>
                  <td className="diff-cell-transition">
                    <span className={`transition-badge transition-${row.transition}`} style={t}>{transitionLabel(row.transition)}</span>
                    {row.ambiguity&&<span className="transition-ambiguity" title={row.ambiguity}>ambiguous</span>}
                  </td>
                  <td className="diff-cell-evidence">
                    {row.referenceEvidence&&row.candidateEvidence&&(
                      <div className="evidence-comparison">
                        <span className="evidence-side">Ref: {row.referenceEvidence.rows??'—'}{row.referenceEvidence.complete===false?' (partial)':''}</span>
                        <span className="evidence-arrow">to</span>
                        <span className="evidence-side">Cand: {row.candidateEvidence.rows??'—'}{row.candidateEvidence.complete===false?' (partial)':''}</span>
                      </div>
                    )}
                  </td>
                  <td className="diff-cell-action">
                    <button className="diff-action-btn" onClick={()=>onSelectObligation?.(row.obligationId)}>Open investigation</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length>pageSize && <nav aria-label="Behavior comparison pages">
          <button type="button" disabled={currentPage===0} onClick={()=>setPage(currentPage-1)}>Previous</button>
          <span aria-live="polite">Page {currentPage+1} of {Math.ceil(filtered.length/pageSize)}</span>
          <button type="button" disabled={(currentPage+1)*pageSize>=filtered.length} onClick={()=>setPage(currentPage+1)}>Next</button>
        </nav>}
      </div>

      {/* Legend */}
      <div className="diff-legend">
        <span className="legend-item"><span className="legend-dot transition-newly_contradicted"></span>Regression (newly contradicted)</span>
        <span className="legend-item"><span className="legend-dot transition-unchanged_supported"></span>Verified (unchanged supported)</span>
        <span className="legend-item"><span className="legend-dot transition-unresolved"></span>Unresolved (insufficient evidence)</span>
        <span className="legend-item"><span className="legend-dot transition-applicability_changed"></span>Scope changed</span>
        <span className="legend-item"><span className="legend-dot transition-possible_fix"></span>Possible fix</span>
      </div>
    </section>
  );
}
