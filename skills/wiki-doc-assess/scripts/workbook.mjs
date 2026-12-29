import { Workbook, SpreadsheetFile, FileBlob } from '@oai/artifact-tool';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

export async function build(docs, rows, dest){
  const wb=Workbook.create({defaultFont:'Helvetica Neue'});
  const s=wb.worksheets.add('章节筛选'), t=wb.worksheets.add('文档汇总');
  const end=rows.length+1, last=docs.length+1;
  const font={name:'Helvetica Neue',size:10,color:'#16344B'};
  const safe=x=>typeof x==='string'&&x.startsWith('=')?"'"+x:x;
  const setup=(sheet,headers,items,widths,height,name)=>{
    const n=items.length+1, m=headers.length;
    const area=sheet.getRangeByIndexes(0,0,n,m);
    area.values=[headers,...items.map(a=>a.map(safe))];
    const table=sheet.tables.add(area,true,name);
    table.style='TableStyleLight1';table.showFilterButton=true;
    area.format.font=font;area.format.rowHeight=height;
    area.format.verticalAlignment='center';area.format.wrapText=true;
    widths.forEach((width,j)=>sheet.getCell(0,j).format.columnWidth=width);
    const head=sheet.getRangeByIndexes(0,0,1,m);
    head.format.fill='#DBEAF1';head.format.font={...font,bold:true};
    head.format.horizontalAlignment='center';head.format.rowHeight=34;
    sheet.freezePanes.freezeRows(1);sheet.freezePanes.freezeColumns(3);
  };
  const fields=['编号','文档','章节或主题','原文位置','选入 Wiki','选入 RAG','Wiki 分','RAG 分','建议','Wiki 评议','RAG 评议','关联条件','阅读状态',
    '问题价值','提炼增益','复用价值','判断影响','适用边界','查阅需求','原文必要性','可定位性','上下文完整','适用范围'];
  setup(s,fields,rows.map(r=>[r.id,r.name,r.title,r.position,null,null,null,null,null,
      r.wiki.reason,r.rag.reason,r.context,r.state,...(r.wiki.parts??Array(5).fill(null)),...(r.rag.parts??Array(5).fill(null))]),
      [11,26,26,19,16,16,13,13,16,41,41,36,15,15,15,15,15,15,15,17,15,18,15],48,'SectionReview');
  for(const [col,color] of [['E','#CCECE6'],['F','#D8E6FF']])s.getRange(col+'1').format.fill=color;
  const flag=(col,i)=>'=IF('+col+i+'="","待核",IF('+col+i+'>=7,"是",IF('+col+i+'>=5,"复核","否")))';
  function score(a,b,i){
    const x=a+i+':'+b+i;
    return '=IF(OR(M'+i+'<>"已读",COUNT('+x+')<>5,MIN('+x+')<0,MAX('+x+')>2),"",SUM('+x+'))';
  }
  s.getRange('E2:I'+end).formulas=rows.map((_,k)=>{
    const i=k+2;
    return [flag('G',i),flag('H',i),score('N','R',i),score('S','W',i),
      '=IF(OR(E'+i+'="复核",F'+i+'="复核",E'+i+'="待核",F'+i+'="待核"),"需核对",IF(E'+i+'="是",IF(F'+i+'="是","双收","仅 Wiki"),IF(F'+i+'="是","仅 RAG","均不收")))'];
  });
  for(const block of ['E2:F','I2:I','M2:M'])s.getRange(block+end).format.horizontalAlignment='center';
  for(const block of ['G2:H','N2:W']){
    const area=s.getRange(block+end);area.format.horizontalAlignment='right';area.setNumberFormat('0');
  }
  s.getRange('N1:R1').format.fill='#CCECE6';s.getRange('S1:W1').format.fill='#D8E6FF';
  s.dataValidations.add({range:'N2:W'+end,rule:{type:'whole',operator:'between',formula1:0,formula2:2}});
  for(const [c,fill] of [['E','#CCECE6'],['F','#D8E6FF']]){
    const a=s.getRange(c+'2:'+c+end);
    a.conditionalFormats.addCustom('='+c+'2="是"',{fill,font:{bold:true,color:'#16344B'}});
    a.conditionalFormats.addCustom('=OR('+c+'2="复核",'+c+'2="待核")',{fill:'#FFF1C8',font:{color:'#854D0E'}});
  }
  setup(t,['文档','评议范围数','已读','Wiki 入选','RAG 入选','其中双收','需核对','文档建议','Wiki 最高分','RAG 最高分','原件位置','版本 SHA-256'],
    docs.map(d=>[d.name,null,null,null,null,null,null,null,null,null,d.file,d.sha256]),
    [28,17,13,16,16,16,14,32,17,17,60,44],64,'DocumentSummary');
  t.getRange('B2:J'+last).formulas=docs.map((d,k)=>{
    const i=k+2;
    const col=c=>"'章节筛选'!$"+c+"$2:$"+c+"$"+end;
    const count=(c,v)=>'=COUNTIFS('+col('B')+',$A'+i+','+col(c)+',"'+v+'")';
    const peak=(score,flag)=>'=IF('+count(flag,'待核').slice(1)+'=B'+i+',"待核",_xlfn.MAXIFS('+col(score)+','+col('B')+',$A'+i+'))';
    return ['=COUNTIF('+col('B')+',$A'+i+')',count('M','已读'),count('E','是'),count('F','是'),count('I','双收'),count('I','需核对'),
      '=IF(D'+i+'>0,IF(E'+i+'>0,"分项收录","选入 Wiki"),IF(E'+i+'>0,"选入 RAG",IF(G'+i+'>0,"待核","均不收")))&IF(AND(G'+i+'>0,D'+i+'+E'+i+'>0),"，部分待核","")',peak('G','E'),peak('H','F')];
  });
  t.getRange('B2:G'+last).format.horizontalAlignment='right';t.getRange('B2:G'+last).setNumberFormat('0');
  t.getRange('H2:H'+last).format.horizontalAlignment='center';
  t.getRange('I2:J'+last).format.horizontalAlignment='right';t.getRange('I2:J'+last).setNumberFormat('0');
  t.getRange('G2:G'+last).conditionalFormats.addCustom('=G2>0',{fill:'#FFF1C8'});
  t.freezePanes.freezeColumns(1);
  wb.recalculate();
  const file=path.join(dest,'文档与章节评议.xlsx');
  await (await SpreadsheetFile.exportXlsx(wb)).save(file);
  const check=await SpreadsheetFile.importXlsx(await FileBlob.load(file));
  check.recalculate();
  const a=check.worksheets.getItemAt(0),b=check.worksheets.getItemAt(1);
  assert.equal(a.name,s.name);assert.equal(b.name,t.name);
  const values=a.getRange('E2:I'+end).values;
  rows.forEach((r,j)=>assert.deepEqual(values[j],[r.wiki.flag,r.rag.flag,r.wiki.score??'',r.rag.score??'',r.decision],r.id));
  const totals=b.getRange('B2:G'+last).values;
  const peaks=b.getRange('I2:J'+last).values;
  docs.forEach((d,j)=>{
    const set=rows.filter(r=>r.name===d.name),n=f=>set.filter(f).length;
    assert.deepEqual(totals[j],[set.length,n(r=>r.state==='已读'),n(r=>r.wiki.flag==='是'),n(r=>r.rag.flag==='是'),n(r=>r.decision==='双收'),n(r=>r.decision==='需核对')]);
    assert.deepEqual(peaks[j],['wiki','rag'].map(key=>{const scores=set.map(r=>r[key].score).filter(v=>v!==null);return scores.length?Math.max(...scores):'待核'}));
  });
  const errors=await check.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',options:{useRegex:true,maxResults:10}});
  console.log(errors.ndjson);
  for(const [sheet,area] of [[a,'A1:K'+Math.min(6,end)],[b,'A1:J'+Math.min(6,last)]]){
    console.log((await check.inspect({kind:'table',range:sheet.name+'!'+area,include:'values,formulas',tableMaxRows:2,tableMaxCols:9,maxChars:750})).ndjson);
    if(process.env.REVIEW_PREVIEW){
      const image=await wb.render({sheetName:sheet.name,range:area,scale:1,format:'png'});
      await fs.writeFile(path.join(process.env.REVIEW_PREVIEW,sheet.name+'.png'),new Uint8Array(await image.arrayBuffer()));
    }
  }
  if(rows[0].state==='已读'){
    for(const [p,expect] of [[[2,2,1,1,1],'是'],[[2,2,1,1,0],'复核'],[[1,1,1,1,0],'否'],[[null,1,1,1,0],'待核']]){
      a.getRange('N2:R2').values=[p];check.recalculate();assert.equal(a.getRange('E2').values[0][0],expect);
    }
  }
}
