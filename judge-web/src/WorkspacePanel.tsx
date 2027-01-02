import { useEffect, useRef, useState } from 'react';
import ExecutionOnboarding from './ExecutionOnboarding';
import AdaptiveDecision from './AdaptiveDecision';
import CancellationReceiptPanel from './CancellationReceiptPanel';
import EvidenceCompleteness from './EvidenceCompleteness';
import BehavioralDiff from './BehavioralDiff';
import VerifyFixPanel from './VerifyFixPanel';
import { type WorkspaceOverview, type AtcSession } from './platform/authClient';

interface RunnerSummary {runnerId:string;status:string;expiresAt:string;lastSeenAt:string|null;capabilities:string[]}
interface Project { id: string; name: string; created_at: string; onboarding_step?: string }
interface Contract { id: string; title: string; promise_text: string; state: string; version: number; created_at: string }
interface Investigation { id: string; objective: string; status: string; created_at: string }
interface AuditEvent { id: string; action: string; target: string; created_at: string }
interface Candidate { id: string; kind: string; method: string | null; path: string | null; file: string; line: number; classification: string; engine: string | null; detail: string }
interface SourceSnapshot { proposal?:unknown; id: string; digest: string; file_count: number; byte_count: number; origin: string; created_at: string; onboarding_step: string | null; candidates: Candidate[] }
interface Mapping { id: string; user_interaction: string; http_request: string | null; server_route: string | null; effect_site: string | null; provenance: string; state: string; revision_digest: string }
interface Job { id: string; kind: string; status: string; manifest_digest: string; requested_at: string; completed_at: string | null; failure: string | null }
interface Evidence { id: string; collector: string; authority: string; scope: string; withdrawn_at: string | null }
interface Obligation { id: string; kind: string; title: string; review_state: string; limitations: string; revision_digest: string }
interface InvestigationRun { id: string; obligation_id: string; status: string; verdict: string | null; conclusion: string | null; spent_steps: number; created_at: string }
interface InvestigationStep { id: string; seq: number; ordinal: number | null; kind: string; detail: string; state: string; created_at: string }
interface EvidenceReceipt {id:string;job_id:string;collector:string;collector_version:string;scope:string;authority:string;completeness:string;source_identity:string;run_id:string;recorded_at:string;payload_digest:string;withdrawn_at:string|null;withdrawal_reason:string|null;effect_id:string|null;collectorId?:string;observedAtBefore?:string;observedAtAfter?:string;operation?:string;correlationKey?:string;scenario?:string;failureMechanism?:string;boundary?:unknown;event?:string}
interface InvestigationDetail extends InvestigationRun { observerAttempts?: { receiptId:string; attempt:number; httpStatus:number; dispatchedNs:string|null; observedNs:string|null; injectedResponseLoss:boolean }[]; adaptiveState?:unknown; currentVerdict?:string|null;verdictStatus?:'historical-superseded'|'historical-evidence-unverifiable'|'current-recorded';integrityProblems?:string[];receipts?:EvidenceReceipt[]; steps: InvestigationStep[]; findings: { title: string; severity: string; verdict: string; remediation: string; superseded_at: string | null; superseded_reason: string | null }[]; plan: { known: string[]; inferred: string[]; needsVerification: string[] } | null }
// The detail API retains plan as persisted JSON text. Normalize it explicitly
// rather than treating a serialized plan or unavailable subfield as an array.
function normalizeInvestigation(raw:unknown):InvestigationDetail{
 if(!raw||typeof raw!=='object'||typeof (raw as any).id!=='string'||typeof (raw as any).status!=='string')throw new Error('Investigation detail is unavailable.');
 const data=raw as Record<string,unknown>;let plan:unknown=data.plan;try{if(typeof plan==='string')plan=JSON.parse(plan)}catch{plan=null}
 const strings=(x:unknown)=>Array.isArray(x)?x.filter((v):v is string=>typeof v==='string'):[];
 const parsed=plan&&typeof plan==='object'?{known:strings((plan as any).known),inferred:strings((plan as any).inferred),needsVerification:strings((plan as any).needsVerification)}:null;
 return {...data,plan:parsed,steps:Array.isArray(data.steps)?data.steps:[],findings:Array.isArray(data.findings)?data.findings:[],receipts:Array.isArray(data.receipts)?data.receipts:[]} as unknown as InvestigationDetail
}
interface GuidanceEntry { id: string; wording: string; kind: string; file: string; line: number; classification: string; snapshotId: string; revisionDigest: string; obligations: { id: string; kind: string; title: string; reviewState: string; verdict: string | null; investigationId: string | null }[]; stale: boolean }
interface ComparisonRow { obligationId: string; kind: string; title: string; referenceState: string | null; candidateState: string | null; transition: string; logicalEffectId?: string | null; version?: number }
interface ReleaseComparison { referenceDigest: string; candidateDigest: string; coverage: { applicable: number; matched: number; coverageRatio: number }; comparability: { comparable: boolean; reason: string | null }; rows: ComparisonRow[]; summary: Record<string, number> }

interface WorkspacePanelProps {
  session: AtcSession;
  overview: WorkspaceOverview | null;
  onRefresh: () => void;
}

export default function WorkspacePanel({ session, overview, onRefresh }: WorkspacePanelProps) {
  const personal = overview?.workspaces.find(space => space.kind === 'personal');
  const workspaceId = personal?.id;
  const role=personal?.role;const canWrite=role==='owner'||role==='editor';const canReview=canWrite||role==='reviewer';
  const storageKey=workspaceId?'atc-selected-project:'+session.user.id+':'+workspaceId:null;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [contracts, setContracts] = useState<Contract[] | null>(null);
  const [investigations, setInvestigations] = useState<Investigation[] | null>(null);
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newProject, setNewProject] = useState('');
  const [selectedProject, setSelectedProject] = useState<string | null>(null);
  const projectRef = useRef<string | null>(null);
  const [snapshot, setSnapshot] = useState<SourceSnapshot | null>(null);
  const [importing, setImporting] = useState(false);
  const [mappings, setMappings] = useState<Mapping[] | null>(null);
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [evidence, setEvidence] = useState<Record<string, Evidence[] | null>>({});
  const [repoOwner, setRepoOwner] = useState('');
  const [repoName, setRepoName] = useState('');
  const [jobStatus, setJobStatus] = useState<Record<string, Job | undefined>>({});
  const [obligations, setObligations] = useState<Obligation[] | null>(null);
  const [runs, setRuns] = useState<InvestigationRun[] | null>(null);
  const [openRun, setOpenRun] = useState<InvestigationDetail | null>(null);
  const openRunReq = useRef(0);
  const [autoAdvance, setAutoAdvance] = useState(false);
  const advanceEpoch=useRef(0);
  const [guidance, setGuidance] = useState<GuidanceEntry[] | null>(null);
  const [guidanceFilter, setGuidanceFilter] = useState('');
  const [comparison, setComparison] = useState<ReleaseComparison | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<Array<{ id: string; digest: string; created_at: string }>>([]);
  const compareGeneration = useRef(0);
  const [referenceId, setReferenceId] = useState<string>('');
  const [candidateId, setCandidateId] = useState<string>('');
  function changeRevision(set:(id:string)=>void,id:string){
    ++compareGeneration.current;
    set(id);
    setComparison(null);
    setCompareError(null);
    setComparing(false);
  }
  function shortDigest(digest: string) { return digest.slice(0, 12); }
  async function handleCompareReleases() {
    if (comparing || !referenceId || !candidateId || referenceId === candidateId) return;
    const project = selectedProject;
    if (!project) return;
    setComparing(true); setCompareError(null);
    const gen = ++compareGeneration.current;
    try {
      const response = await fetch(`/api/workspace/projects/${project}/comparison`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ referenceSnapshotId: referenceId, candidateSnapshotId: candidateId })
      });
      if (project !== projectRef.current || gen !== compareGeneration.current) return;
      if (response.ok) { const result = await response.json(); if (project === projectRef.current && gen === compareGeneration.current) setComparison(result); }
      else setCompareError('Comparison failed: ' + response.status);
    } finally {
      if (project === projectRef.current && gen === compareGeneration.current) setComparing(false);
    }
  }
  async function handleSelfCheck() {
    if (comparing || !snapshot?.id) return;
    const project = selectedProject;
    if (!project) return;
    setComparing(true); setCompareError(null);
    const gen = ++compareGeneration.current;
    try {
      const response = await fetch(`/api/workspace/projects/${project}/comparison`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ referenceSnapshotId: snapshot.id, candidateSnapshotId: snapshot.id })
      });
      if (project !== projectRef.current || gen !== compareGeneration.current) return;
      if (response.ok) { const result = await response.json(); if (project === projectRef.current && gen === compareGeneration.current) setComparison(result); }
      else setCompareError('Comparison failed: ' + response.status);
    } finally {
      if (project === projectRef.current && gen === compareGeneration.current) setComparing(false);
    }
  }
  const [runners,setRunners]=useState<RunnerSummary[]|null>(null);
  const [withdraw,setWithdraw]=useState<EvidenceReceipt|null>(null);const [withdrawReason,setWithdrawReason]=useState('');
  const [withdrawing,setWithdrawing]=useState(false);
  function resetProjectViews() {
    setContracts(null); setInvestigations(null); setSnapshot(null); setSnapshots([]); setMappings(null);
    setObligations(null); setRuns(null); setGuidance(null); setGuidanceFilter('');
    setOpenRun(null); setAutoAdvance(false); setComparison(null);setWithdraw(null);setWithdrawReason(''); setCompareError(null);
    setReferenceId(''); setCandidateId('');
    setJobs(null); setJobStatus({}); setEvidence({});setRunners(null);
  }
  function chooseProject(project: string | null) {
    if (project === projectRef.current) return;
    projectRef.current = project;
    if(storageKey){try{if(project)sessionStorage.setItem(storageKey,project);else sessionStorage.removeItem(storageKey)}catch{}}
    setSelectedProject(project); resetProjectViews(); setNotice(null);
  }
  function refreshSourceViews(project: string) {
    if (project !== projectRef.current) return;
    setSnapshot(null); setSnapshots([]); setMappings(null); setObligations(null); setRuns(null); setGuidance(null);
    setComparison(null); setOpenRun(null); setAutoAdvance(false); setJobStatus({}); setEvidence({});
    fetch('/api/workspace/projects/'+project+'/source', {cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(data=>{if(project===projectRef.current&&data?.digest)setSnapshot(data as SourceSnapshot)}).catch(()=>null);
    fetch('/api/workspace/projects/'+project+'/snapshots', {cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(data=>{if(project===projectRef.current&&data)setSnapshots((data.snapshots??[]).map((s:any)=>({id:s.id,digest:s.digest,created_at:s.created_at})))}).catch(()=>null);
    fetch('/api/workspace/projects/'+project+'/mappings', {cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(data=>{if(project===projectRef.current&&data)setMappings(data.mappings??[])}).catch(()=>null);
    fetch('/api/workspace/projects/'+project+'/obligations', {cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(data=>{if(project===projectRef.current&&data)setObligations(data.obligations??[])}).catch(()=>null);
    fetch('/api/workspace/projects/'+project+'/guidance', {cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(data=>{if(project===projectRef.current&&data)setGuidance(data.guidance??[])}).catch(()=>null);
    fetch('/api/workspace/projects/'+project+'/investigation-runs', {cache:'no-store'}).then(r=>r.ok?r.json():null)
      .then(data=>{if(project===projectRef.current&&data)setRuns(data.investigations??[])}).catch(()=>null);
  }


  useEffect(() => {
    if (!workspaceId) { setProjects(null); setAudit(null); chooseProject(null); return; }
    let cancelled = false;
    fetch(`/api/workspace/workspaces/${workspaceId}/projects`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled){const rows=data.projects??[];setProjects(rows);if(!projectRef.current&&storageKey){try{const saved=sessionStorage.getItem(storageKey);if(saved&&rows.some((r:Project)=>r.id===saved))chooseProject(saved)}catch{}}} })
      .catch(() => { if (!cancelled) setProjects(null); });
    fetch(`/api/workspace/workspaces/${workspaceId}/audit`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setAudit(data.events ?? []); })
      .catch(() => { if (!cancelled) setAudit(null); });
    return () => { cancelled = true; };
  }, [workspaceId]);

  useEffect(() => {
    if (!selectedProject) { setContracts(null); setInvestigations(null); setSnapshot(null); return; }
    let cancelled = false;
    fetch(`/api/workspace/projects/${selectedProject}/contracts`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setContracts(data.contracts ?? []); })
      .catch(() => { if (!cancelled) setContracts(null); });
    fetch(`/api/workspace/projects/${selectedProject}/investigations`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setInvestigations(data.investigations ?? []); })
      .catch(() => { if (!cancelled) setInvestigations(null); });
    fetch(`/api/workspace/projects/${selectedProject}/source`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled && data && data.digest) setSnapshot(data as SourceSnapshot); else if (!cancelled) setSnapshot(null); })
      .catch(() => { if (!cancelled) setSnapshot(null); });
    fetch('/api/workspace/projects/'+selectedProject+'/snapshots', {cache:'no-store'})
      .then(async r=>r.ok?r.json():null)
      .then(data=>{if(!cancelled&&data)setSnapshots(data.snapshots??[]);}).catch(()=>null);
    fetch(`/api/workspace/projects/${selectedProject}/mappings`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setMappings(data.mappings ?? []); })
      .catch(() => { if (!cancelled) setMappings(null); });
    fetch(`/api/workspace/projects/${selectedProject}/obligations`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setObligations(data.obligations ?? []); })
      .catch(() => { if (!cancelled) setObligations(null); });
    fetch(`/api/workspace/projects/${selectedProject}/investigation-runs`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setRuns(data.investigations ?? []); })
      .catch(() => { if (!cancelled) setRuns(null); });
    fetch(`/api/workspace/projects/${selectedProject}/guidance`, { cache: 'no-store' })
      .then(async r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(data => { if (!cancelled) setGuidance(data.guidance ?? []); })
      .catch(() => { if (!cancelled) setGuidance(null); });
    return () => { cancelled = true; };
  }, [selectedProject]);

  useEffect(()=>{
    if(!selectedProject){setRunners(null);return}let active=true;
    const refresh=()=>fetch('/api/workspace/projects/'+selectedProject+'/runners',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(data=>{if(active)setRunners(Array.isArray(data?.runners)?data.runners:null)}).catch(()=>{if(active)setRunners(null)});
    void refresh();const timer=setInterval(()=>{if(document.visibilityState==='visible')void refresh()},10000);
    return()=>{active=false;clearInterval(timer)}
  },[selectedProject]);
  // Only one progress request at a time; cancellation/selection invalidates late results.
  useEffect(() => {
    if (!canWrite||!autoAdvance || !selectedProject || !openRun || !['planning', 'running', 'awaiting_runner'].includes(openRun.status)) return;
    const epoch=advanceEpoch.current,project=selectedProject,run=openRun.id;
    let stopped=false,timer:ReturnType<typeof setTimeout>|undefined;
    const valid=()=>!stopped&&epoch===advanceEpoch.current&&projectRef.current===project;
    const poll=async()=>{
      try{
        const advance=await fetch('/api/workspace/projects/'+project+'/investigation-runs/'+run+'/advance',{method:'POST'});
        if(!advance.ok)throw new Error('Progress request was rejected ('+advance.status+'). Refresh or resume after resolving the issue.');
        const detail=await fetch('/api/workspace/projects/'+project+'/investigation-runs/'+run,{cache:'no-store'});
        if(!detail.ok)throw new Error('Current investigation status could not be retrieved.');
        const current=normalizeInvestigation(await detail.json());
        if(!valid())return;
        setOpenRun(current);
        if(!['planning','running','awaiting_runner'].includes(current.status)){
          setAutoAdvance(false);
          const next=await fetch('/api/workspace/projects/'+project+'/investigation-runs',{cache:'no-store'});
          if(next.ok&&valid()){const list=await next.json();if(valid())setRuns(list.investigations??[])}
          return;
        }
      }catch(e){if(valid()){setAutoAdvance(false);setNotice(e instanceof Error?e.message:'Runner progress unavailable.')}return}
      if(valid())timer=setTimeout(()=>void poll(),2000);
    };
    timer=setTimeout(()=>void poll(),2000);
    return ()=>{stopped=true;if(timer)clearTimeout(timer)};
  }, [autoAdvance, openRun?.id,openRun?.status, selectedProject,canWrite]);

  async function importRepository() {
    if (!selectedProject || !repoOwner.trim() || !repoName.trim()) return;
    setImporting(true);
    setNotice(null);
    try {
      const response = await fetch(`/api/workspace/projects/${selectedProject}/repository`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ owner: repoOwner.trim(), repository: repoName.trim() })
      });
      if (response.ok) {
        const data = await response.json() as { candidates: Candidate[] };
        setNotice('Repository connected. ' + data.candidates.length + ' structural candidates discovered at the exact commit.');
        onRefresh();
        refreshSourceViews(selectedProject);
      } else {
        const body = await response.json().catch(() => ({}));
        setNotice('Repository connect failed: ' + String(body.message ?? response.status));
      }
    } finally {
      setImporting(false);
    }
  }

  async function reviewMapping(mappingId: string, decision: 'confirmed' | 'rejected') {
    const response = await fetch(`/api/workspace/projects/${selectedProject}/mappings/${mappingId}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision })
    });
    if (selectedProject !== projectRef.current) return;
    if (response.ok) {
      setNotice('Mapping '+decision+'. Confirmation records human review of the source path, not runtime evidence.');
      fetch(`/api/workspace/projects/${selectedProject}/mappings`, { cache: 'no-store' })
        .then(r => r.json()).then(d => {if(selectedProject===projectRef.current)setMappings(d.mappings??[])});
    } else setNotice('Mapping review failed ('+response.status+'). Nothing was approved.');
  }

  async function createMappingFromCandidate(candidate: Candidate) {
    if (!selectedProject || !snapshot) return;
    const response = await fetch(`/api/workspace/projects/${selectedProject}/mappings`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        snapshotId: snapshot.id,
        interactionId: candidate.id,
        userInteraction: 'User triggers ' + (candidate.method ?? '') + ' ' + (candidate.path ?? candidate.detail),
        httpRequest: (candidate.method ?? '') + ' ' + (candidate.path ?? ''),
        serverRoute: candidate.kind === 'route' ? (candidate.method ?? '') + ' ' + (candidate.path ?? '') : null,
        effectSite: candidate.file + ':' + candidate.line,
        effectKind: candidate.kind,
        provenance: candidate.classification === 'static' ? 'static' : 'inferred',
        sourceFile: candidate.file,
        sourceLine: candidate.line
      })
    });
    if (response.ok) {
      await response.json();
      if(selectedProject!==projectRef.current)return;
      setNotice('Mapping drafted from the candidate. Confirm or reject it below; no review has been recorded yet.');
      fetch(`/api/workspace/projects/${selectedProject}/mappings`, { cache: 'no-store' })
        .then(r=>r.json()).then(d=>{if(selectedProject===projectRef.current)setMappings(d.mappings??[])});
    } else if(selectedProject===projectRef.current){setNotice('Mapping draft failed ('+response.status+').');
    }
  }

  async function startRunnerJob() {
    if (!selectedProject || !snapshot) return;
    const manifest = {
      revisionDigest: snapshot.digest,
      scenario: 'Discovered interaction scenario',
      steps: [{ argv: ['node', '-e', 'process.stdout.write("scenario step")'], timeoutMs: 30000 }],
      budgets: { totalTimeoutMs: 60000, maxBufferBytes: 1048576 }
    };
    const response = await fetch(`/api/workspace/projects/${selectedProject}/jobs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'collect_only', manifest })
    });
    if (response.ok) {
      const data = await response.json() as { id: string };
      setNotice('Runner job queued. It waits for an authorized runner to pick it up.');
      setJobStatus(current => ({ ...current, [data.id]: { id: data.id, kind: 'collect_only', status: 'queued', manifest_digest: '', requested_at: new Date().toISOString(), completed_at: null, failure: null } }));
    }
  }

  async function proposeObligationsForSnapshot() {
    if (!selectedProject || !snapshot) return;
    const response = await fetch(`/api/workspace/projects/${selectedProject}/obligations`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ snapshotId: snapshot.id })
    });
    if (response.ok) {
      const data = await response.json() as { created: number };
      setNotice(data.created === 0 ? 'No new obligations for this snapshot — existing candidates already cover it.' : data.created + ' typed obligation candidates proposed from discovery. Review and approve them before investigating.');
      fetch(`/api/workspace/projects/${selectedProject}/obligations`, { cache: 'no-store' })
        .then(r => r.json()).then(d => setObligations(d.obligations ?? []));
    }
  }

  async function reviewObligationState(obligationId: string, decision: 'approved' | 'superseded') {
    const response = await fetch(`/api/workspace/projects/${selectedProject}/obligations/${obligationId}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision })
    });
    if (response.ok) {
      fetch(`/api/workspace/projects/${selectedProject}/obligations`, { cache: 'no-store' })
        .then(r => r.json()).then(d => setObligations(d.obligations ?? []));
    }
  }

  async function startInvestigation(obligationId: string) {
    if (!selectedProject||!canWrite) return;
    const response = await fetch(`/api/workspace/projects/${selectedProject}/investigation-runs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ obligationId, budgetCents: 200 })
    });
    if (response.ok) {
      const run = await response.json() as { id: string };
      const detailResponse=await fetch(`/api/workspace/projects/${selectedProject}/investigation-runs/${run.id}`, {cache:'no-store'});if(!detailResponse.ok){setNotice('Investigation created but status could not be read. Refresh investigations.');return}const detail=await detailResponse.json();
      if(selectedProject!==projectRef.current)return;
      setOpenRun(normalizeInvestigation(detail));
      setAutoAdvance(true);
      setNotice('Investigation started. A planned experiment does not establish execution. The timeline shows its current status.');
    } else {const reason=await response.json().catch(()=>null);if(selectedProject===projectRef.current)setNotice(reason?.message??'Investigation could not start ('+response.status+').')}
  }

  async function withdrawReceipt(){
    if(!selectedProject||!openRun||!withdraw||!canReview||!withdrawReason.trim()||withdrawing)return;
    const project=selectedProject,run=openRun.id,receipt=withdraw;
    setWithdrawing(true);
    try{
      const response=await fetch('/api/workspace/projects/'+project+'/jobs/'+receipt.job_id+'/evidence',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({evidenceId:receipt.id,reason:withdrawReason.trim()})});
      if(!response.ok)throw new Error('Withdrawal was not accepted ('+response.status+').');
      const recheck=await fetch('/api/workspace/projects/'+project+'/investigation-runs/'+run,{cache:'no-store'});
      if(!recheck.ok)throw new Error('Withdrawal accepted, but current verdict could not be read. Refresh the timeline.');
      const detail=await recheck.json();if(project!==projectRef.current)return;setOpenRun(normalizeInvestigation(detail));setWithdraw(null);setWithdrawReason('');setNotice('Evidence withdrawal recorded. Historical findings are retained; inspect the current verdict separately.');
    }catch(e){if(project===projectRef.current)setNotice(e instanceof Error?e.message:'Withdrawal unavailable.')}
    finally{setWithdrawing(false)}
  }
  async function cancelOpenInvestigation(){
    if(!selectedProject||!openRun||!canWrite)return;
    const project=selectedProject,run=openRun.id;
    ++advanceEpoch.current;setAutoAdvance(false);
    try{const response=await fetch('/api/workspace/projects/'+project+'/investigation-runs/'+run,{method:'DELETE'});if(!response.ok)throw new Error('Cancellation not accepted ('+response.status+')');
      const detail=await fetch('/api/workspace/projects/'+project+'/investigation-runs/'+run,{cache:'no-store'});if(!detail.ok)throw new Error('Cancellation accepted; refresh to confirm current status.');
      const current=await detail.json();if(project!==projectRef.current)return;setOpenRun(normalizeInvestigation(current));setNotice('Investigation status: '+current.status+'. No new result has been assumed. Cancellation does not roll back effects already committed.');
      const list=await fetch('/api/workspace/projects/'+project+'/investigation-runs',{cache:'no-store'}).then(r=>r.json());if(project===projectRef.current)setRuns(list.investigations??[]);
    }catch(e){if(project===projectRef.current)setNotice(e instanceof Error?e.message:'Cancellation unavailable.')}
  }
  async function openInvestigation(runId: string) {
    const reqId=++openRunReq.current;
    const project=selectedProject;
    ++advanceEpoch.current;setAutoAdvance(false);
    const response=await fetch(`/api/workspace/projects/${project}/investigation-runs/${runId}`, {cache:'no-store'});
    if(reqId!==openRunReq.current||project!==projectRef.current)return;
    if(!response.ok){setNotice('Investigation status unavailable ('+response.status+').');return}
    const detail=await response.json();
    if(reqId!==openRunReq.current||project!==projectRef.current)return;
    setOpenRun(normalizeInvestigation(detail));setWithdraw(null);setWithdrawReason('');
    setAutoAdvance(false);
  }

  async function importSource(files: FileList | null) {
    if (!selectedProject || !files || files.length === 0) return;
    setImporting(true);
    setNotice(null);
    try {
      const payload: { path: string; content: string }[] = [];
      let total = 0;
      for (const file of Array.from(files).slice(0, 400)) {
        if (total + file.size > 3 * 1024 * 1024) { setNotice('Selection exceeds the 3 MiB import budget.'); setImporting(false); return; }
        total += file.size;
        payload.push({ path: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name, content: await file.text() });
      }
      const response = await fetch(`/api/workspace/projects/${selectedProject}/source`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ origin: 'upload', files: payload })
      });
      if (response.ok) {
        const data = await response.json() as { digest: string; candidates: Candidate[] };
        setNotice('Source imported. ' + data.candidates.length + ' structural candidates found. Nothing here is verified runtime truth yet.');
        onRefresh();
        refreshSourceViews(selectedProject);
      } else {
        const body = await response.json().catch(() => ({}));
        setNotice(response.status === 413 ? 'Import too large.' : 'Source import failed: ' + String(body.message ?? response.status));
      }
    } finally {
      setImporting(false);
    }
  }

  async function createProject() {
    if (!workspaceId || !newProject.trim()) return;
    const response = await fetch(`/api/workspace/workspaces/${workspaceId}/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: newProject.trim() })
    });
    if (response.ok) {
      setNewProject('');
      setNotice('Project created.');
      onRefresh();
      const data = await response.json();
      if (data?.id) chooseProject(data.id);
      fetch(`/api/workspace/workspaces/${workspaceId}/projects`, { cache: 'no-store' })
        .then(r => r.json()).then(d => setProjects(d.projects ?? []));
    } else {
      setNotice(response.status === 401 ? 'Signed out. Sign in again.' : 'Project creation failed.');
    }
  }

  async function saveContract() {
    if (!selectedProject) return;
    const title = document.getElementById('contract-title') as HTMLInputElement | null;
    const promise = document.getElementById('contract-promise') as HTMLTextAreaElement | null;
    if (!title?.value.trim() || !promise?.value.trim()) return;
    const response = await fetch(`/api/workspace/projects/${selectedProject}/contracts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: title.value.trim(), promiseText: promise.value.trim(), payload: {} })
    });
    if (response.ok) {
      title.value = ''; promise.value = '';
      setNotice('Draft contract saved. It stays in draft until it is reviewed and approved.');
      fetch(`/api/workspace/projects/${selectedProject}/contracts`, { cache: 'no-store' })
        .then(r => r.json()).then(d => setContracts(d.contracts ?? []));
    } else {
      setNotice(response.status === 401 ? 'Signed out. Sign in again.' : 'Contract save failed.');
    }
  }

  async function saveInvestigation() {
    if (!selectedProject) return;
    const objective = document.getElementById('investigation-objective') as HTMLTextAreaElement | null;
    if (!objective?.value.trim()) return;
    const response = await fetch(`/api/workspace/projects/${selectedProject}/investigations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ objective: objective.value.trim() })
    });
    if (response.ok) {
      objective.value = '';
      setNotice('Investigation recorded. Execution arrives with the runner integration.');
      fetch(`/api/workspace/projects/${selectedProject}/investigations`, { cache: 'no-store' })
        .then(r => r.json()).then(d => setInvestigations(d.investigations ?? []));
    } else {
      setNotice(response.status === 401 ? 'Signed out. Sign in again.' : 'Investigation save failed.');
    }
  }

  async function deleteAccount() {
    if (!confirm('Delete your account and all workspace data? This cannot be undone.')) return;
    const response = await fetch('/api/workspace/account', { method: 'DELETE' });
    if (response.ok) {
      window.location.reload();
    } else {
      setNotice('Account deletion failed. Try again.');
    }
  }

  const name = session.user.name || session.user.email || 'Signed in';

  return <section id="workspace" className="section-block workspace-block" aria-labelledby="workspace-heading">
    <header className="section-heading"><div><h2 id="workspace-heading" tabIndex={-1}>{projects?.find(project=>project.id===selectedProject)?.name??'Developer workspace'}</h2></div>
      <details className="workspace-actions">
        <summary>Account settings</summary><p>Signed in as {name}</p>
        <a className="secondary-button workspace-export" href="/api/workspace/export" download>Export my data</a>
        <button type="button" className="text-button workspace-delete" onClick={() => void deleteAccount()}>Delete account</button>
      </details>
    </header>
    <p className="workspace-intro">{selectedProject?'Review a rule or open an investigation for this project.':'Choose or create a project to review an application and investigate its retry behavior.'} Role: <strong>{role??'not established'}</strong>.</p>
    {notice && <p role="status" className="workspace-notice">{notice}</p>}
    <nav className="workspace-quick-links" aria-label="Workspace actions"><a href="#onboarding">Verify an application</a><a href="#run-investigation">Investigations</a><a href="#release-comparison">Compare releases</a><a href="#release-impact">Release impact</a><a href="#guidance-registry">Guidance</a><a href="#remediation">CI and remediation</a></nav>
    <div className="workspace-grid">
      <ExecutionOnboarding key={(selectedProject??'none')+':'+(snapshot?.digest??'none')} projectId={selectedProject} revision={snapshot?.digest??null} proposal={snapshot?.proposal} role={role} state={{source:!!snapshot,interaction:!!mappings?.some(m=>m.state==='confirmed'&&m.revision_digest===snapshot?.digest),obligation:!!obligations?.some(o=>o.review_state==='approved'&&o.revision_digest===snapshot?.digest),run:!!runs?.some(r=>r.verdict!==null&&obligations?.some(o=>o.id===r.obligation_id&&o.revision_digest===snapshot?.digest))}} onApproved={()=>setNotice('Execution binding recorded. Select a current approved obligation to run an investigation.')}/>
      <div className="workspace-card">
        <h3>Projects</h3>
        {projects === null ? <p className="workspace-empty">Projects unavailable.</p> : projects.length === 0 ? <p className="workspace-empty">No projects yet.</p> : (
          <ul className="workspace-list">{projects.map(project =>
            <li key={project.id}><button type="button" className={selectedProject === project.id ? 'selected' : ''} onClick={() => chooseProject(project.id)}>{project.name}</button></li>
          )}</ul>
        )}
        <form className="workspace-inline-form" onSubmit={e => { e.preventDefault(); void createProject(); }}>
          <label htmlFor="new-project-name">New project</label>
          <input id="new-project-name" value={newProject} onChange={e => setNewProject(e.target.value)} maxLength={120} placeholder="Application name" autoComplete="off"/>
          <button type="submit" className="secondary-button" disabled={!workspaceId||!canWrite}>Create</button>
        </form>
      </div>
      <div className="workspace-card">
        <h3>Reviewed contracts{selectedProject ? '' : ' · select a project'}</h3>
        {contracts === null ? <p className="workspace-empty">{selectedProject ? 'Contracts unavailable.' : 'Select a project to see its contracts.'}</p> : contracts.length === 0 ? <p className="workspace-empty">No contracts in this project yet.</p> : (
          <ul className="workspace-list workspace-rows">{contracts.map(contract =>
            <li key={contract.id}><span><strong>{contract.title}</strong><small>{contract.promise_text}</small></span><span className={'workspace-state state-' + contract.state}>{contract.state}</span></li>
          )}</ul>
        )}
        {selectedProject && <div className="workspace-form">
          <label htmlFor="contract-title">Contract title</label>
          <input id="contract-title" maxLength={120} placeholder="Booking is created at most once" autoComplete="off"/>
          <label htmlFor="contract-promise">Promise text</label>
          <textarea id="contract-promise" rows={3} maxLength={8192} placeholder="The reviewed user-facing promise, in the product's own words."/>
          <button type="button" className="secondary-button" disabled={!canWrite} onClick={() => void saveContract()}>Save draft contract</button>
        </div>}
      </div>
      <div className="workspace-card">
        <h3>Investigations</h3>
        {investigations === null ? <p className="workspace-empty">{selectedProject ? 'Investigations unavailable.' : 'Select a project to see its investigations.'}</p> : investigations.length === 0 ? <p className="workspace-empty">No investigations in this project yet.</p> : (
          <ul className="workspace-list workspace-rows">{investigations.map(item =>
            <li key={item.id}><span><strong>{item.objective}</strong><small>{new Date(item.created_at).toLocaleString()}</small></span><span className={'workspace-state state-' + item.status}>{item.status}</span></li>
          )}</ul>
        )}
        {selectedProject && <div className="workspace-form">
          <label htmlFor="investigation-objective">Objective</label>
          <textarea id="investigation-objective" rows={2} maxLength={8192} placeholder="What should the investigation determine?" autoComplete="off"/>
          <button type="button" className="secondary-button" disabled={!canWrite} onClick={() => void saveInvestigation()}>Record investigation</button>
        </div>}
      </div>
      <div className="workspace-card workspace-card-wide" id="connect-source">
        <h3>Repository connection{selectedProject ? '' : ' · select a project'}</h3>
        <p className="workspace-empty">Connect an authorized public GitHub repository to snapshot its exact commit and discover candidates. Private repositories need a scoped read-only token configured on the server.</p>
        {selectedProject && <form className="workspace-inline-form" onSubmit={e => { e.preventDefault(); void importRepository(); }}>
          <label htmlFor="repo-owner">Owner</label>
          <input id="repo-owner" value={repoOwner} onChange={e => setRepoOwner(e.target.value)} placeholder="owner" autoComplete="off" maxLength={100}/>
          <label htmlFor="repo-name">Repository</label>
          <input id="repo-name" value={repoName} onChange={e => setRepoName(e.target.value)} placeholder="repository" autoComplete="off" maxLength={100}/>
          <button type="submit" className="secondary-button" disabled={importing||!canWrite}>Connect and discover</button>
        </form>}
        {importing && <p className="workspace-empty" role="status">Fetching and analysing the repository archive…</p>}
      </div>
      <div className="workspace-card workspace-card-wide" id="source-discovery">
        <h3>Source discovery{selectedProject ? '' : ' · select a project'}</h3>
        <p className="workspace-empty">Import JavaScript/TypeScript or Python files to discover routes, client calls, durable-effect candidates and interaction handlers. Discoveries are static or inferred structural facts — never verified runtime behaviour.</p>
        {selectedProject && <div className="workspace-form">
          <label htmlFor="source-files">Source files</label>
          <input id="source-files" type="file" multiple onChange={e => void importSource(e.target.files)} disabled={importing||!canWrite} />
          {importing && <p className="workspace-empty" role="status">Importing and analysing…</p>}
        </div>}
        {snapshot && <div>
          <p className="workspace-meta">Snapshot <code>{snapshot.digest.slice(0, 16)}…</code> · {snapshot.file_count} files · {snapshot.byte_count} bytes · {snapshot.origin} · {new Date(snapshot.created_at).toLocaleString()}</p>
          {snapshot.candidates.length === 0
            ? <p className="workspace-empty">No candidates discovered in this snapshot yet.</p>
            : <table className="workspace-candidates"><caption className="sr-only">Discovered structural candidates</caption><thead><tr><th scope="col">Kind</th><th scope="col">Where</th><th scope="col">What</th><th scope="col">Basis</th></tr></thead><tbody>
              {snapshot.candidates.slice(0, 50).map(candidate => <tr key={candidate.id}>
                <td><span className={'workspace-state cand-' + candidate.kind}>{candidate.kind.replace('_', ' ')}</span></td>
                <td><code>{candidate.file}:{candidate.line}</code></td>
                <td>{candidate.method ? <strong>{candidate.method} </strong> : null}{candidate.path ?? candidate.detail}</td>
                <td><span className={'workspace-state ' + (candidate.classification === 'static' ? 'state-static' : 'state-inferred')}>{candidate.classification}</span></td>
              </tr>)}
            </tbody></table>}
          {snapshot && snapshot.candidates.length > 0 && (
            <div className="workspace-form">
              <h4 className="workspace-subheading">Draft a mapping from a candidate</h4>
              <select disabled={!canWrite} className="workspace-select" aria-label="Draft mapping candidate" defaultValue="" onChange={e => {
                const candidate = snapshot.candidates.find(entry => entry.id === e.target.value);
                if (candidate) void createMappingFromCandidate(candidate);
                e.currentTarget.value = '';
              }}>
                <option value="" disabled>Select a candidate to map…</option>
                {snapshot.candidates.slice(0, 60).map(candidate => (
                  <option key={candidate.id} value={candidate.id}>{candidate.kind}: {(candidate.method ?? '') + ' ' + (candidate.path ?? candidate.detail)} ({candidate.file.split('/').pop()}:{candidate.line})</option>
                ))}
              </select>
            </div>
          )}
        </div>}
      </div>
      <div className="workspace-card workspace-card-wide" id="review-interaction">
        <h3>Execution mappings</h3><p className="workspace-empty"><a href="#source-discovery">Choose a discovered interaction</a>, then explicitly confirm its current mapping below.</p>
        {mappings === null ? <p className="workspace-empty">Mappings unavailable.</p> : mappings.length === 0 ? <p className="workspace-empty">No mappings yet. Map a discovered candidate to review its execution path.</p> : (
          <ul className="workspace-list workspace-rows">{mappings.map(mapping =>
            <li key={mapping.id}>
              <span><strong>{mapping.http_request ?? mapping.user_interaction}</strong><small>{mapping.server_route ?? '—'} → {mapping.effect_site ?? '—'}</small></span>
              <span className="workspace-actions-cell">
                <span className={'workspace-state prov-' + mapping.provenance}>{mapping.provenance}</span>
                <span className={'workspace-state state-' + mapping.state}>{mapping.state}</span>
                {canReview && mapping.revision_digest === snapshot?.digest && ['draft','rejected'].includes(mapping.state) && <button type="button" className="text-button" onClick={()=>void reviewMapping(mapping.id,'confirmed')}>Confirm mapping</button>}
                {canReview && mapping.revision_digest === snapshot?.digest && ['draft','confirmed'].includes(mapping.state) && <button type="button" className="text-button" onClick={()=>void reviewMapping(mapping.id,'rejected')}>Reject mapping</button>}
                {(mapping.state === 'stale'||mapping.revision_digest!==snapshot?.digest) && <small>Historical mapping — draft against the latest source before review.</small>}
              </span>
            </li>
          )}</ul>
        )}
      </div>
      <div className="workspace-card workspace-card-wide" id="guidance-registry">
        <h3>Guidance registry{selectedProject ? '' : ' · select a project'}</h3>
        <p className="workspace-empty">User-facing promises discovered in source, joined with their reviewed obligations and verification status. Unreviewed candidates are marked as such — they are never presented as established guarantees.</p>
        {guidance !== null && guidance.length > 0 && (
          <input className="workspace-select workspace-filter" placeholder="Filter guidance…" value={guidanceFilter} onChange={e => setGuidanceFilter(e.target.value)} aria-label="Filter guidance"/>
        )}
        {guidance === null ? <p className="workspace-empty">Registry unavailable.</p> : guidance.length === 0 ? <p className="workspace-empty">No guidance entries yet. Import source with retry-related wording or reviewed obligations.</p> : (
          <ul className="workspace-list workspace-rows">{guidance
            .filter(entry => !guidanceFilter || (entry.wording + entry.file).toLowerCase().includes(guidanceFilter.toLowerCase()))
            .slice(0, 15).map(entry =>
            <li key={entry.id}>
              <span><strong>{entry.wording}</strong><small>{entry.file}:{entry.line} · {entry.classification} · snapshot {entry.revisionDigest.slice(0, 10)}…</small></span>
              <span className="workspace-actions-cell">
                {entry.obligations.length === 0
                  ? <span className="workspace-state prov-unknown">no reviewed obligation</span>
                  : entry.obligations.map(obligation =>
                    <span key={obligation.id} className="workspace-actions-cell">
                      <span className={'workspace-state state-' + obligation.reviewState}>{obligation.kind} · {obligation.reviewState}</span>
                      {obligation.verdict && <span className={'workspace-state verdict-' + obligation.verdict}>{obligation.verdict}</span>}
                    </span>)}
              </span>
            </li>
          )}</ul>
        )}
      </div>
      <div className="workspace-card workspace-card-wide" id="release-comparison">
        <h3>Release comparison{selectedProject ? '' : ' · select a project'}</h3>
        <p className="workspace-empty">Compare reviewed obligation outcomes between two source snapshots. Applicability changes are reported explicitly — existing contradictions never mask new regressions.</p>
        {!selectedProject ? (
          <p className="workspace-empty">Select a project to enable release comparison.</p>
        ) : snapshots.length === 0 ? (
          <p className="workspace-empty">No source snapshots imported yet. Import source to enable release comparison.</p>
        ) : (
          <>
            <div className="workspace-compare-controls">
              <label htmlFor="compare-reference">Reference revision</label>
              <select id="compare-reference" value={referenceId} onChange={e => changeRevision(setReferenceId,e.target.value)} aria-label="Reference revision">
                <option value="">— select reference —</option>
                {snapshots.map(s => <option key={s.id} value={s.id}>{shortDigest(s.digest)} · {new Date(s.created_at).toLocaleString()}</option>)}
              </select>
              <label htmlFor="compare-candidate">Candidate revision</label>
              <select id="compare-candidate" value={candidateId} onChange={e => changeRevision(setCandidateId,e.target.value)} aria-label="Candidate revision">
                <option value="">— select candidate —</option>
                {snapshots.map(s => <option key={s.id} value={s.id}>{shortDigest(s.digest)} · {new Date(s.created_at).toLocaleString()}</option>)}
              </select>
              <button type="button" className="text-button" disabled={!referenceId||!candidateId}
                onClick={()=>{changeRevision(setReferenceId,candidateId);setCandidateId(referenceId);}}>Swap revisions</button>
            </div>
            <div className="workspace-compare-actions">
              <button type="button" className="secondary-button" disabled={comparing || !referenceId || !candidateId || referenceId === candidateId} onClick={handleCompareReleases}>
                {comparing ? 'Comparing…' : referenceId === candidateId ? 'Select two distinct revisions' : 'Compare releases'}
              </button>
              <button type="button" className="text-button" disabled={comparing || !snapshot?.id} onClick={handleSelfCheck}>
                Self-check current snapshot
              </button>
            </div>
            {compareError && <p className="workspace-notice" role="alert">{compareError}</p>}
            {comparison && (
              <BehavioralDiff key={comparison.referenceDigest+comparison.candidateDigest} comparison={comparison} onSelectObligation={(id)=>void startInvestigation(id)}/>
            )}
          </>
        )}
      </div>
      <div className="workspace-card workspace-card-wide" id="review-promise">
        <h3>Obligations{selectedProject ? '' : ' · select a project'}</h3>
        <p className="workspace-empty">Typed correctness candidates derived from discovery: at-most-once effects, idempotent retries, duplicate resources and jobs. Review them before an investigation runs — unreviewed candidates still carry their provenance and limits.</p>
        {selectedProject && snapshot && <button type="button" className="secondary-button" disabled={!canWrite} onClick={() => void proposeObligationsForSnapshot()}>Propose obligations from the current snapshot</button>}
        {obligations === null ? <p className="workspace-empty">Obligations unavailable.</p> : obligations.length === 0 ? <p className="workspace-empty">No obligation candidates yet. Import source, then propose them from the snapshot.</p> : (
          <ul className="workspace-list workspace-rows">{obligations.slice(0, 20).map(obligation =>
            <li key={obligation.id}>
              <span><strong>{obligation.title}</strong><small>{obligation.limitations}</small></span>
              <span className="workspace-actions-cell">
                <span className={'workspace-state state-' + obligation.review_state}>{obligation.review_state}</span>
                {obligation.revision_digest!==snapshot?.digest && <small>Historical source revision — review a current candidate first.</small>}
                {canReview && obligation.review_state === 'discovered' && obligation.revision_digest===snapshot?.digest && <button type="button" className="text-button" onClick={() => void reviewObligationState(obligation.id, 'approved')}>Approve</button>}
                <button type="button" className="secondary-button workspace-start-button" disabled={!canWrite||obligation.review_state !== 'approved'||obligation.revision_digest!==snapshot?.digest} onClick={() => void startInvestigation(obligation.id)}>Investigate</button>
              </span>
            </li>
          )}</ul>
        )}
      </div>
      <div className="workspace-card workspace-card-wide" id="run-investigation">
        <h3>Investigations</h3>
        {runs === null ? <p className="workspace-empty">Runs unavailable.</p> : runs.length === 0 ? <p className="workspace-empty">No investigations yet. Approve an obligation and start one — the engine plans, executes a controlled experiment and reports what the evidence supports.</p> : (
          <ul className="workspace-list workspace-rows">{runs.slice(0, 12).map(run =>
            <li key={run.id}>
              <span><strong>{run.verdict?'Recorded: '+run.verdict:'Investigation'} · {run.status}</strong><small>{new Date(run.created_at).toLocaleString()} · {run.spent_steps} steps</small></span>
              <span className="workspace-actions-cell">
                {run.verdict&&<small>Historical list; open for current evidence status.</small>}
                <button type="button" className="text-button" onClick={() => void openInvestigation(run.id)}>Open timeline</button>
              </span>
            </li>
          )}</ul>
        )}
        {openRun && <div className="investigation-detail"><AdaptiveDecision state={openRun.adaptiveState}/>
          <h4 className="workspace-subheading">Run {openRun.id.slice(0, 18)}… · {openRun.status}</h4>
          <div className="workspace-notice"><strong>Current verdict: {openRun.verdictStatus==='current-recorded'||openRun.verdictStatus?.startsWith('historical-')?(openRun.currentVerdict??'Not established'):'Not supplied by this API'}</strong>{openRun.verdict&&<p>Recorded verdict: {openRun.verdict}{openRun.verdictStatus?.startsWith('historical-')?' · historical, supporting evidence no longer current':''}</p>}</div>
          {canWrite&&['planning','running','awaiting_runner'].includes(openRun.status)&&<button type="button" className="secondary-button" onClick={()=>void cancelOpenInvestigation()}>Cancel investigation (not rollback)</button>}{openRun.plan && <div className="investigation-plan">
            <div><strong>Known</strong><ul>{openRun.plan.known.map(item => <li key={item}>{item}</li>)}</ul></div>
            <div><strong>Inferred</strong><ul>{openRun.plan.inferred.map(item => <li key={item}>{item}</li>)}</ul></div>
            <div><strong>Needs verification</strong><ul>{openRun.plan.needsVerification.map(item => <li key={item}>{item}</li>)}</ul></div>
          </div>}
          <ol className="investigation-timeline">
            {(openRun.steps??[]).map((step, displayIndex) => <li key={step.id} className={'step-kind-' + step.kind}>
              <span className="workspace-state step-badge">{step.kind}</span>
              <span className="step-meta">append {step.ordinal ?? displayIndex + 1} · budget step {step.seq}</span>
              <span className="step-detail">{step.detail.length > 240 ? <details><summary>{step.detail.slice(0, 140)}…</summary><pre className="step-full-detail">{step.detail}</pre></details> : step.detail}</span>
            </li>)}
          </ol>
          {openRun.status==='awaiting_runner'&&canWrite&&!autoAdvance&&<button type="button" className="secondary-button" onClick={()=>setAutoAdvance(true)}>Resume checking runner progress</button>}{openRun.status === 'awaiting_runner' && <p className="workspace-empty" role="status">Waiting for an authorized runner. Execution has not been observed. Register a project-scoped runner through the local CLI, configure its isolated test workspace and credentials locally, then start <code>node scripts/atc-runner.mjs</code>. Never paste a runner token here. Cancel if no compatible runner is available.</p>}
          {openRun.conclusion && <p className="workspace-notice">{openRun.verdictStatus?.startsWith('historical-')?'Historical conclusion: ':''}{openRun.conclusion}</p>}
          {openRun.integrityProblems?.length? <ul className="workspace-notice">{openRun.integrityProblems.map(problem=><li key={problem}>{problem}</li>)}</ul>:null}
          <EvidenceCompleteness investigation={openRun}/>
          {openRun.status==='cancelled'&&selectedProject&&<CancellationReceiptPanel key={selectedProject+openRun.id} projectId={selectedProject} investigationId={openRun.id} canWrite={canWrite}/>}
          <h4>Evidence receipts</h4>{!openRun.receipts?.length?<p className="workspace-empty">No independently inspectable receipt metadata supplied for this run. This is not proof that nothing happened.</p>:<ul className="workspace-list receipt-list">{openRun.receipts.map(receipt=><li key={receipt.id} id={'receipt-'+receipt.id} className="workspace-card"><strong>{receipt.collectorId??receipt.collector} · {receipt.authority} · {receipt.completeness}</strong><p className="workspace-empty">{receipt.scope} · {receipt.operation??'Operation unknown'} · {receipt.scenario??'Scenario unspecified'}</p><p>{receipt.withdrawn_at?'Withdrawn — historical only: '+(receipt.withdrawal_reason??'Reason unavailable'):'Recorded '+receipt.recorded_at}</p><details><summary>Receipt metadata</summary><pre>{JSON.stringify(receipt,null,2)}</pre></details>{canReview&&!receipt.withdrawn_at&&<button type="button" className="text-button" onClick={()=>{setWithdraw(receipt);setWithdrawReason('')}}>Review withdrawal</button>}</li>)}</ul>}
          <section aria-labelledby="observed-attempts-heading">
            <h4 id="observed-attempts-heading">Observed HTTP attempts</h4>
            {!openRun.observerAttempts?.length ? <p className="workspace-empty">The current receipts contain no inspectable HTTP attempt stream.</p> :
              <>
                <p className="workspace-empty">The runner reports each request and response. Times are monotonic within the same receipt. Overlap is possible and a response does not establish durable state.</p>
                <div className="diff-table-wrap" tabIndex={0}><table className="diff-table">
                  <thead><tr><th scope="col">Attempt</th><th scope="col">Observed response</th><th scope="col">Dispatch → observation (ns)</th><th scope="col">Evidence</th></tr></thead>
                  <tbody>{openRun.observerAttempts.map(attempt=><tr key={attempt.receiptId+':'+attempt.attempt}>
                    <th scope="row">{attempt.attempt}</th><td>HTTP {attempt.httpStatus}{attempt.injectedResponseLoss?' · response loss injected':''}</td>
                    <td>{attempt.dispatchedNs??'Unknown'} → {attempt.observedNs??'Unknown'}</td>
                    <td><a href={'#receipt-'+attempt.receiptId}>HTTP receipt</a></td>
                  </tr>)}</tbody>
                </table></div>
              </>}
          </section>
          {withdraw&&<div className="binding-review"><h4>Withdraw selected evidence</h4><p>Receipt <code>{withdraw.id}</code>. This retains history and may invalidate dependent conclusions. Enter the reason and explicitly confirm.</p><label>Withdrawal reason<textarea value={withdrawReason} maxLength={2048} onChange={e=>setWithdrawReason(e.target.value)}/></label><button type="button" className="secondary-button" disabled={!withdrawReason.trim()||withdrawing} onClick={()=>void withdrawReceipt()}>Confirm withdrawal</button><button type="button" className="text-button" onClick={()=>{setWithdraw(null);setWithdrawReason('')}}>Keep evidence</button></div>}
          {(openRun.findings?.length??0) > 0 && openRun.findings.map(finding =>
            <div key={finding.title} className={finding.superseded_at ? 'workspace-notice workspace-finding-superseded' : 'workspace-notice'}>
              <strong>{finding.title}</strong> ({finding.severity}){finding.superseded_at ? <> · <em>superseded / withdrawn evidence — no longer current</em></> : null}<br/>
              {finding.superseded_reason ? <small>{finding.superseded_reason}<br/></small> : null}
              <small>Suggested remediation (hypothesis, unverified): {finding.remediation}</small><br/>
              <a className="workspace-report-link" href={`/api/workspace/projects/${selectedProject}/investigation-runs/${openRun.id}/report`} download>Download reproducible report</a>{' '}<a className="workspace-report-link" href={`/api/workspace/projects/${selectedProject}/investigation-runs/${openRun.id}/report?redacted=1`} download>Download shareable summary</a>
            </div>
          )}
          {selectedProject && <VerifyFixPanel key={selectedProject+openRun.id} project={selectedProject} run={openRun.id} canWrite={canWrite} onOpenRun={id=>void openInvestigation(id)}/>}
        </div>}
      </div>
      <div className="workspace-card workspace-card-wide">
        <h3>Runner jobs{selectedProject ? '' : ' · select a project'}</h3>
        <p className="workspace-empty">{runners===null?'Runner registration status not available; do not assume a local runner is connected.':runners.length===0?'No registered runner for this project. A queued experiment cannot execute without compatible authorization.':'Registered runner status (last poll is not an online or isolation guarantee).'}</p>
        {runners&&runners.length>0&&<ul className="workspace-list workspace-rows">{runners.map(r=><li key={r.runnerId}><span><strong>{r.runnerId}</strong><small>{r.capabilities.length?r.capabilities.join(', '):'No capabilities reported'} · {r.lastSeenAt?'Last observed poll '+new Date(r.lastSeenAt).toLocaleString():'Never observed polling'} · expires {new Date(r.expiresAt).toLocaleString()}</small></span><span className="workspace-state">{r.status}</span></li>)}</ul>}
        <p className="workspace-empty">Jobs wait in the project queue until a runner with a scoped credential picks them up. Nothing here mutates your application without an explicit manifest.</p>
        {selectedProject && snapshot && <button type="button" className="secondary-button" disabled={!canWrite} onClick={() => void startRunnerJob()}>Queue a collect-only job for the current snapshot</button>}
        {snapshot && jobStatus && Object.keys(jobStatus).length > 0 && (
          <ul className="workspace-list workspace-rows">{Object.values(jobStatus).filter(Boolean).map(job =>
            <li key={job!.id}><span><strong>{job!.kind}</strong><small>manifest {job!.manifest_digest ? job!.manifest_digest.slice(0, 12) + '…' : 'queued'}</small></span><span className={'workspace-state state-' + job!.status}>{job!.status}</span></li>
          )}</ul>
        )}
      </div>
      <div className="workspace-card workspace-card-wide">
        <h3>Workspace audit trail</h3>
        {audit === null ? <p className="workspace-empty">Audit events unavailable.</p> : audit.length === 0 ? <p className="workspace-empty">No audit events yet.</p> : (
          <ul className="workspace-list workspace-rows workspace-audit">{audit.slice(0, 10).map(event =>
            <li key={event.id}><span><strong>{event.action}</strong><small>{event.target}</small></span><small>{new Date(event.created_at).toLocaleString()}</small></li>
          )}</ul>
        )}
      </div>
    </div>
  </section>;
}
