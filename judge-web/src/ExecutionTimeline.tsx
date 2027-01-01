/* ============================================================================
   After the Click · Build 66 · Interactive Execution Timeline
   
   Generates timelines from actual observed events. Represents:
   - Request, Timeout, Retry, Database write, Existing record retrieval,
   - Background job creation, Independent readback, Final verdict
   
   Distinguishes observed and inferred events. Includes expandable event
   details, evidence references, and accessible text alternatives.
   ============================================================================ */

import {useMemo,useState} from 'react';

function Arrow(){return <span style={{display:'inline-block',width:'12px',height:'12px',borderTop:'2px solid currentColor',borderRight:'2px solid currentColor',transform:'rotate(45deg)',marginLeft:'4px'}}/>;}

type TimelineEvent = {
  id:string;
  attempt:number;
  component:string;
  operation:string;
  record?:string|null;
  observedAt?:number|null;
  recordIds?:string[];
  sources?:Array<{file:string;line:number;kind:string}>;
  eventType:'request'|'timeout'|'retry'|'write'|'readback'|'job'|'verdict'|'other';
  isObserved:boolean;
  isInferred:boolean;
  isUnavailable:boolean;
};

type ExecutionTimelineProps = {
  events:TimelineEvent[];
  title?:string;
};

function eventIcon(type:string){
  switch(type){
    case 'request': return '▶';
    case 'timeout': return '⏱';
    case 'retry': return '↩';
    case 'write': return '✎';
    case 'readback': return '👁';
    case 'job': return '⚙';
    case 'verdict': return '✓';
    default: return '•';
  }
}

function eventColor(type:string){
  switch(type){
    case 'request': return '#55e0bb';
    case 'timeout': return '#f2c36a';
    case 'retry': return '#8be4d0';
    case 'write': return '#a3e3ad';
    case 'readback': return '#55764a';
    case 'job': return '#ff8c82';
    case 'verdict': return '#55e0bb';
    default: return '#a0b7b1';
  }
}

function eventLabel(type:string){
  switch(type){
    case 'request': return 'Request';
    case 'timeout': return 'Timeout';
    case 'retry': return 'Retry';
    case 'write': return 'Write';
    case 'readback': return 'Readback';
    case 'job': return 'Job';
    case 'verdict': return 'Verdict';
    default: return 'Event';
  }
}

export default function ExecutionTimeline({
  events,
  title = 'Execution timeline'
}:ExecutionTimelineProps){
  const [expandedId,setExpandedId]=useState<string|null>(null);

  const sorted=useMemo(()=>{
    return [...events].sort((a,b)=>{
      const ta=a.observedAt??0;
      const tb=b.observedAt??0;
      return ta-tb;
    });
  },[events]);

  return (
    <section className="execution-timeline" aria-label="Execution timeline">
      <div className="timeline-header">
        <h3>{title}</h3>
        <p className="timeline-subtitle">
          {sorted.length} event{sorted.length!==1?'s':''} observed
          {sorted.filter((e:TimelineEvent)=>e.isInferred).length>0?` · {sorted.filter((e:TimelineEvent)=>e.isInferred).length} inferred`:''}
        </p>
      </div>
      <div className="timeline-events">
        {sorted.map((event:TimelineEvent,index:number)=>{
          const isExpanded=expandedId===event.id;
          const tc=eventColor(event.eventType);
          return (
            <div key={event.id} className={`timeline-event event-${event.eventType}`}>
              <div className="timeline-marker" style={{backgroundColor:tc,color:'#0b2019'}}>
                {eventIcon(event.eventType)}
              </div>
              <div className="timeline-content">
                <div className="timeline-event-type">{eventLabel(event.eventType)}</div>
                <div className="timeline-event-title">
                  {event.component}
                  {event.operation && <span> · {event.operation}</span>}
                </div>
                <div className="timeline-event-detail">
                  {event.record && <span>Record: {event.record}</span>}
                  {event.recordIds && event.recordIds.length>0 && <span> · {event.recordIds.length} record{sorted.length!==1?'s':''}</span>}
                </div>
                <div className="timeline-event-time">
                  {event.observedAt?new Date(event.observedAt).toLocaleTimeString():'—'}
                </div>
              </div>
              {isExpanded && (
                <div className="timeline-evidence">
                  <div><strong>Attempt:</strong> {event.attempt}</div>
                  {event.recordIds && event.recordIds.length>0 && (
                    <div><strong>Record IDs:</strong> {event.recordIds.join(', ')}</div>
                  )}
                  {event.sources && event.sources.length>0 && (
                    <div>
                      <strong>Source references:</strong>
                      <ul style={{margin:'4px 0 0',paddingLeft:'16px'}}>
                        {event.sources.map((s:{file:string;line:number;kind:string},i:number)=>(
                          <li key={i}>{s.file}:{s.line} ({s.kind})</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div>
                    <strong>Evidence type:</strong>
                    {event.isObserved?'Observed':''}
                    {event.isInferred?' Inferred':''}
                    {event.isUnavailable?' Unavailable':''}
                  </div>
                  <button
                    type="button"
                    className="text-button"
                    onClick={()=>setExpandedId(expandedId===event.id?null:event.id)}
                  >
                    {isExpanded?'Collapse details':'Show details'} <Arrow/>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="timeline-legend">
        {['request','timeout','retry','write','readback','job','verdict'].map(type=>{
          const tc=eventColor(type);
          return (
            <span key={type} className="timeline-legend-item">
              <span style={{display:'inline-block',width:'10px',height:'10px',borderRadius:'50%',backgroundColor:tc}}/>
              {eventLabel(type)}
            </span>
          );
        })}
      </div>
    </section>
  );
}
