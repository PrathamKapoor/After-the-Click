import assert from 'node:assert/strict';
import { test } from 'node:test';
import { importOtlp, importOtlpLimits } from '../src/evidence-import.ts';

const traceId = '112233445566778899aabbccddeeff00';
const traceTwo = '2233445566778899aabbccddeeff0011';
const parentId = '1122334455667788';
const childId = '2233445566778899';
const missingId = 'ffee112233445566';
const started = '1800000000000000001';
const ended = '1800000000000000008';
const secret = 'PRIVATE-TRACE-MARKER';
const wrap = (spans: unknown[]) => ({
  resourceSpans: [{
    resource: {attributes:[{key:'service.instance.id',value:{stringValue:secret}}]},
    scopeSpans: [{scope:{name:secret},spans}]
  }]
});
const row = (spanId: string, extra: object = {}) => ({
  name:secret, traceId, spanId, startTimeUnixNano:started,endTimeUnixNano:ended,...extra
});

test('imports out-of-order OTLP spans with scoped parent links, status and lossless timing', () => {
  const imported = importOtlp(JSON.stringify(wrap([
    row(childId,{name:'book.write', parentSpanId:parentId,kind:'SPAN_KIND_CLIENT',status:{code:1,message:secret},
      attributes:[{key:'db.statement',value:{stringValue:secret}}],events:[{name:secret}]}),
    row(parentId)
  ])), { aliases:new Map([['book.write','observed-booking']]) });
  assert.equal(imported.schemaVersion,1);
  assert.equal(imported.authority,'reported-telemetry');
  assert.equal(imported.durability,'unknown');
  assert.equal(imported.spans[0].parent,'span-2');
  assert.equal(imported.spans[0].parentState,'linked');
  assert.equal(imported.spans[0].label,'observed-booking');
  assert.equal(imported.spans[0].status,'OK');
  assert.equal(imported.spans[0].kind,'CLIENT');
  assert.equal(imported.spans[0].elapsedNs,'7');
  assert.equal(imported.spans[0].startedNs,started);
  assert.equal(imported.spans[1].parentState,'root');
  assert.deepEqual(imported.gaps,[]);
  assert.doesNotMatch(JSON.stringify(imported),new RegExp([secret,traceId,childId,parentId,'book.write','db.statement'].join('|')));
});

test('missing and cyclic parent relationships and partial timing are explicit; cross-trace parents never join', () => {
  const imported = importOtlp(wrap([
    row(parentId,{parentSpanId:childId}),
    row(childId,{parentSpanId:parentId,endTimeUnixNano:undefined}),
    row(childId,{traceId:traceTwo,parentSpanId:parentId,droppedEventsCount:2,startTimeUnixNano:ended,endTimeUnixNano:started})
  ]));
  assert.deepEqual(imported.spans.map(span=>span.parentState),['cycle','cycle','missing']);
  assert.ok(imported.spans.every(span=>span.parent===null));
  assert.deepEqual(imported.gaps.map(gap=>gap.reason).sort(),[
    'clock-order','cyclic-parent','cyclic-parent','missing-end','missing-parent','telemetry-truncated'
  ]);
  assert.equal(imported.spans[1].completion,'partial');
  assert.equal(imported.spans[2].elapsedNs,null);
  assert.equal(imported.partial,true);
  const additional = importOtlp(wrap([row(childId,{parentSpanId:missingId})]));
  assert.equal(additional.spans[0].parentState,'missing');
});

test('rejects malformed, oversized and duplicate trace data without reflecting sensitive fields', () => {
  assert.throws(() => importOtlp(secret), /invalid JSON/);
  assert.throws(() => importOtlp(' '.repeat(importOtlpLimits.bytes+1)), /byte limit/);
  assert.throws(() => importOtlp(wrap([row(childId),row(childId)])), /duplicate span/);
  assert.throws(() => importOtlp(wrap([row(childId,{traceId:secret})])), /trace identifier/);
  assert.throws(() => importOtlp(wrap([row(childId,{startTimeUnixNano:secret})])), /timestamp/);
  assert.throws(() => importOtlp(wrap(Array.from({length:importOtlpLimits.spans+1},(_,i)=>
    row((i+1).toString(16).padStart(16,'0'))))), /span limit/);
  assert.throws(() => importOtlp({resourceSpans:[]}), /no spans/);
});
