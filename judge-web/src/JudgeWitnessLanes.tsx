import type { Comparison, Run } from './types';

/** All three perspectives share the same release, repetition and event position.
 * Last portal event is a display state, not proof that a write happened.
 * A record link is shown only when the completed collector read contains that ID. */
export function witnessAt(run: Run | undefined, step: number) {
  const event = run?.trace[step];
  const screen = run?.trace.slice(0, step + 1).filter(e => e.component === 'portal').at(-1);
  const record = event?.record ? run?.records.find(row => row.id === event.record) : undefined;
  return {screen: screen?.operation, event, record};
}

export function JudgeWitnessLanes({data, runIndex, step}:{data:Comparison; runIndex:number; step:number}) {
  const lanes = data.releases.map(release => witnessAt(release.result.runs[runIndex], step));
  return <section aria-label="Synchronized witness lanes" className="judge-lanes">
    <div className="overline">One position · three perspectives</div>
    <h4>What happened at event {step + 1}?</h4>
    <table className="judge-lanes-table">
      <caption className="sr-only">Customer, developer and evidence views for repetition {runIndex + 1}, event {step + 1}</caption>
      <thead><tr><th scope="col">Perspective</th>{data.releases.map((r,i)=><th key={i} scope="col">{i?'Candidate':'Reference'} {r.build}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">Customer screen</th>{lanes.map((l,i)=><td key={i}>{l.screen ?? 'No portal event yet'}</td>)}</tr>
        <tr><th scope="row">Developer trace</th>{lanes.map((l,i)=><td key={i}>{l.event ? <>{l.event.component}: {l.event.operation}<small>Attempt {l.event.attempt}</small></> : 'No event at this position'}</td>)}</tr>
        <tr><th scope="row">Independent record</th>{lanes.map((l,i)=><td key={i}>{data.executed.withhold ? 'Readback withheld' : l.record ? <>{l.record.effect}<code>{l.record.id}</code></> : 'No linked record at this event'}</td>)}</tr>
      </tbody>
    </table>
    <p className="micro">Screen shows the last reported portal event. Record links come from the completed readback, not a database count at this moment. Pausing replay never cancels a run.</p>
  </section>;
}
