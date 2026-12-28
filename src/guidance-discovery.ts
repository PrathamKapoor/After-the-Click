import ts from 'typescript';
import { hashSource } from './source-input.ts';
import type { SourceInput } from './source-input.ts';

/** Static suggestions only: no source is executed and no obligation is inferred. */
export function discoverGuidance(files:SourceInput[], revision:string) {
  const results:{id:string;text:string;source:{file:string;startLine:number;startColumn:number;endLine:number;endColumn:number;startOffset:number;endOffset:number;digest:string};revision:string;interaction:string;trigger:string;effects:string[];confidence:string;classification:string;review:string;assumptions:string[]}[]=[];
  const relevant=/\b(?:retry|try again|timed? out|failed|failure|success|successfully|confirmed|confirmation|received|placed|registered|registration|payment|sent|error|unable|please wait)\b/i;
  for (const file of files) {
    if (/\.md$/i.test(file.file)) {
      for (const [index,match] of Array.from(file.text.matchAll(/[^\r\n]*(?:\r\n|\n|$)/g)).entries()) {
        const line = match[0].replace(/\r?\n$/, '');
        const text=line.trim();
        if (!text || text.length>500 || !relevant.test(text) || /^\s*[#`|]/.test(line)) continue;
        const startColumn = line.indexOf(text) + 1;
        const startOffset = match.index + startColumn - 1;
        results.push({id:hashSource(JSON.stringify([file.file,index,text])),text,source:{file:file.file,startLine:index+1,startColumn,endLine:index+1,endColumn:startColumn+text.length,startOffset,endOffset:startOffset+text.length,digest:file.digest},revision,interaction:'Documentation',trigger:'Not established by static discovery',effects:[],confidence:'candidate',classification:'INFERRED',review:'awaiting review',assumptions:['This text may not describe the selected application interaction.','The trigger and effects require human review and evidence.']});
      }
      continue;
    }
    const script=ts.createSourceFile(file.file,file.text,ts.ScriptTarget.Latest,true,/\.json$/i.test(file.file)?ts.ScriptKind.JSON:file.file.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
    const add=(node:ts.Node,text:string,interaction:string,trigger='Not established by static discovery')=>{
      if (!text.trim() || text.length>500 || !relevant.test(text)) return;
      const startOffset=node.getStart(script),endOffset=node.getEnd();
      const start=script.getLineAndCharacterOfPosition(startOffset);
      const end=script.getLineAndCharacterOfPosition(endOffset);
      results.push({id:hashSource(JSON.stringify([file.file,startOffset,text])),text,
        source:{file:file.file,startLine:start.line+1,startColumn:start.character+1,endLine:end.line+1,endColumn:end.character+1,startOffset,endOffset,digest:file.digest},
        revision,interaction,trigger,effects:[],confidence:'candidate',classification:'INFERRED',review:'awaiting review',
        assumptions:['The text may not be reachable or displayed at runtime.','The trigger and effects require human review and evidence.']});
    };
    const walk=(node:ts.Node)=>{
      if (ts.isJsxText(node)) add(node,node.text.trim(),'UI text');
      if (ts.isStringLiteralLike(node)) {
        const p=node.parent;
        if (ts.isPropertyAssignment(p) && p.initializer===node && (/\.json$/i.test(file.file) || /^(?:message|error|status|description|title|label)$/i.test(p.name.getText(script).replaceAll(/["']/g,'')))) add(node,node.text,/\.json$/i.test(file.file)?'localisation dictionary':'response or UI message');
        else if (ts.isJsxAttribute(p) && /^(?:title|aria-label|placeholder)$/i.test(p.name.getText(script))) add(node,node.text,'UI attribute');
        else if (ts.isCallExpression(p) && p.arguments[0]===node && /^(?:error|alert|toast|notify)$/i.test(p.expression.getText(script))) {
          const code = p.arguments[1];
          const trigger = p.expression.getText(script) === 'error' && code && ts.isNumericLiteral(code) && Number(code.text) >= 400 && Number(code.text) <= 599
            ? `Static error call with status ${code.text}` : undefined;
          add(node,node.text,'message call',trigger);
        }
      }
      ts.forEachChild(node,walk);
    };
    walk(script);
  }
  return results;
}
