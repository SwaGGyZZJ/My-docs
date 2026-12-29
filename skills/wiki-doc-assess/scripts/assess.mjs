import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import os from 'node:os';
import {spawnSync} from 'node:child_process';

const [input, dest, opt] = process.argv.slice(2);
const hash = data => createHash('sha256').update(data).digest('hex');
const lines = data => {
  const text=new TextDecoder('utf-8',{fatal:true}).decode(data);
  assert(!text.includes('\0')&&!text.startsWith('%PDF-'),'请先读取原件并生成带原始位置映射的文本');
  return text.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n');
};
if(input==='--read'){
  const data=await fs.readFile(dest),text=lines(data),sha256=hash(data);
  const start=Number(opt??1),count=Number(process.argv[5]??100),expected=process.argv[6];
  assert(Number.isSafeInteger(start)&&start>0&&start<=text.length&&Number.isSafeInteger(count)&&count>0,'起始行或读取数量无效');
  if(expected)assert.equal(sha256,expected,'原文已变，请重新定位');
  const end=Math.min(text.length,start+count-1);
  console.log(JSON.stringify({file:dest,sha256,start,end,total:text.length}));
  for(let i=start;i<=end;i++)console.log(i+'\t'+text[i-1]);
  console.log(JSON.stringify({through:end,next:end<text.length?end+1:null}));
  process.exit(0);
}
if(input==='--outline'){
  const bytes=await fs.readFile(dest), text=lines(bytes);
  console.log(JSON.stringify({file:dest,sha256:hash(bytes),length:text.length}));
  let fence='';
  text.forEach((line,i)=>{
    const mark=line.match(/^ {0,3}(`{3,}|~{3,})/);
    if(mark){
      if(!fence) fence=mark[1];
      else if(mark[1].startsWith(fence)&&!line.trim().slice(mark[1].length)) fence='';
    }else if(!fence && /^ {0,3}#{1,6}\s/.test(line))console.log(i+1,line);
  });
  process.exit(0);
}
if(!input||!dest||![undefined,'--json-only','--audit'].includes(opt)) throw Error('node assess.mjs review.json OUT [--json-only | --audit]');
// Keep module resolution independent of the user's current project.
if(opt!=='--json-only' && process.env.WIKI_DOC_ISOLATED!==import.meta.url){
  const runtime=path.resolve(process.env.WIKI_DOC_NODE_ROOT||path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node'));
  const node=path.join(runtime,'bin/node'),modules=path.join(runtime,'node_modules');
  await fs.access(node);
  await fs.access(path.join(modules,'@oai/artifact-tool'));
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'wiki-doc-assess-'));
  let status;
  try{
    for(const name of ['assess.mjs','selected.mjs','workbook.mjs'])
      await fs.copyFile(new URL(name,import.meta.url),path.join(dir,name));
    await fs.symlink(modules,path.join(dir,'node_modules'),'dir');
    const main=path.join(dir,'assess.mjs');
    const {pathToFileURL}=await import('node:url');
    const result=spawnSync(node,[main,...process.argv.slice(2)],{
      stdio:'inherit',env:{...process.env,WIKI_DOC_ISOLATED:pathToFileURL(await fs.realpath(main)).href}
    });
    if(result.error)throw result.error;
    status=result.status??1;
  }finally{
    await fs.rm(dir,{recursive:true,force:true});
  }
  process.exit(status);
}
const originals=JSON.parse(await fs.readFile(input,'utf8'));
assert(Array.isArray(originals)&&originals.length);
const rows=[], names=new Set(), revisions=new Map(), docs=[];
const clean=x=>typeof x==='string'&&x.trim().length>0;
function grade(axis, state){
  assert(Array.isArray(axis)&&axis.length===2 && clean(axis[1]),'需有评语或缺口');
  const [raw,reason]=axis;
  if(raw===null) return {parts:null,score:null,flag:'待核',reason};
  assert(state==='已读' && typeof raw==='string' && /^[012]{5}$/.test(raw),'未读或不完整的范围不得打分');
  const parts=raw.split('').map(Number),score=parts.reduce((a,b)=>a+b);
  return {parts,score,flag:score>=7?'是':score>=5?'复核':'否',reason};
}
for(const doc of originals){
  const {file,sha256,units}=doc;
  assert(clean(doc.name)&&clean(file),'缺少原件名称或位置');
  const data=await fs.readFile(file);
  assert.equal(hash(data),sha256,'原件修订已变，请重新阅读');
  const prior=revisions.get(sha256);
  if(prior){
    if(units) assert.deepEqual(units,prior.units,'同一内容有多套评议，先核对差异再导出');
    if(![prior.file,...prior.aliases].some(p=>path.resolve(p)===path.resolve(file))) prior.aliases.push(file);
    continue;
  }
  const d=docs.length;
  let name=doc.name;
  while(names.has(name))name+=' ['+sha256.slice(0,8)+']';
  names.add(name);
  const source={...doc,name,id:'D'+(d+1),aliases:[]};
  docs.push(source);revisions.set(sha256,source);
  let reading=data;
  if(doc.transcript){
    assert(clean(doc.transcript.file)&&clean(doc.transcript.sha256),'缺少抽取文本或其版本');
    reading=await fs.readFile(doc.transcript.file);
    assert.equal(hash(reading),doc.transcript.sha256,'抽取文本已变，请复核原件映射');
  }
  const n=lines(reading).length;
  assert(Array.isArray(units)&&units.length);
  const seen=new Uint8Array(n);
  for(const [i,u] of units.entries()){
    assert(clean(u.title)&&['已读','未读','待解析'].includes(u.state));
    if(doc.transcript)assert(clean(u.locator),'抽取文本必须逐项记录原件位置');
    assert(Array.isArray(u.ranges)&&u.ranges.length);
    for(const [a,b] of u.ranges){
      assert(Number.isInteger(a)&&Number.isInteger(b)&&1<=a&&a<=b&&b<=n,'范围越界');
      for(let j=a-1;j<b;j++){assert(!seen[j],file+' 重复行 '+(j+1));seen[j]=1;}
    }
    const wiki=grade(u.wiki,u.state),rag=grade(u.rag,u.state);
    if(wiki.parts&&wiki.parts[1]===0)assert.equal(wiki.parts[2]+wiki.parts[3],0,'无提炼增益时，不能重复计算原始信息');
    if(rag.parts&&rag.parts[0]===0)assert.equal(rag.score,0,'没有独立检索用途');
    const decision=[wiki,rag].some(a=>['待核','复核'].includes(a.flag))?'需核对':
      wiki.flag==='是'?(rag.flag==='是'?'双收':'仅 Wiki'):(rag.flag==='是'?'仅 RAG':'均不收');
    const context=u.context??'';
    assert(typeof context==='string');
    rows.push({id:source.id+'-'+String(i+1).padStart(2,'0'),docId:source.id,name,file,sha256,
      title:u.title,ranges:u.ranges,position:doc.transcript?u.locator:u.ranges.map(pair=>pair.join('–')).join('、'),
      ...(doc.transcript?{transcript:doc.transcript}:{}),
      context,state:u.state,wiki,rag,decision});
  }
  assert(!seen.includes(0),file+' 漏行 '+(seen.indexOf(0)+1)+'，未读范围也要登记');
}
await fs.mkdir(dest,{recursive:true});
const exportJSON=(name,obj)=>fs.writeFile(path.join(dest,name+'.json'),JSON.stringify(obj,null,2)+'\n');
const lists={};
for(const key of ['wiki','rag']){
  lists[key]=rows.filter(r=>r[key].flag==='是').map(r=>({id:r.id,docId:r.docId,file:r.file,sha256:r.sha256,
    title:r.title,ranges:r.ranges,position:r.position,transcript:r.transcript,context:r.context,score:r[key].score,reason:r[key].reason}));
  const title=key==='wiki'?'LLM Wiki':'RAG';
  await exportJSON(title+' 清单',lists[key]);
  const selected=new Map();
  for(const row of lists[key]){
    if(!selected.has(row.docId))selected.set(row.docId,[]);
    selected.get(row.docId).push(row.id);
  }
  await exportJSON(title+' 文档',docs.filter(d=>selected.has(d.id)).map(d=>({
    id:d.id,name:d.name,file:d.file,sha256:d.sha256,aliases:d.aliases,sections:selected.get(d.id),total:d.units.length
  })));
}
await exportJSON('评议明细',rows);
const both=rows.filter(r=>r.decision==='双收').map(r=>r.id);
if(opt!=='--json-only'){
  const {deliver}=await import('./selected.mjs');
  const wiki=await deliver(docs,rows,dest,'wiki'),rag=await deliver(docs,rows,dest,'rag');
  assert.deepEqual([...wiki].filter(id=>rag.has(id)),both,'两份工作簿交集不符');
}
if(opt==='--audit'){
  const {build}=await import('./workbook.mjs');
  await build(docs,rows,dest);
}
console.log(JSON.stringify({sources:originals.length,documents:docs.length,units:rows.length,
  wikiDocuments:new Set(lists.wiki.map(r=>r.docId)).size,wiki:lists.wiki.length,
  ragDocuments:new Set(lists.rag.map(r=>r.docId)).size,rag:lists.rag.length,
  both:both.length,review:rows.filter(r=>r.decision==='需核对').length,
  unread:rows.filter(r=>r.state!=='已读').length,verifiedSheets:opt==='--json-only'?0:4}));
