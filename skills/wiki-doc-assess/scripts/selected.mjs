import {Workbook,SpreadsheetFile,FileBlob} from '@oai/artifact-tool';
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

export async function deliver(docs,rows,dest,key){
  const wiki=key==='wiki', label=wiki?'LLM Wiki':'RAG', other=wiki?'rag':'wiki';
  const units=rows.filter(r=>r[key].flag==='是');
  const groups=new Map();
  for(const r of units){
    if(!groups.has(r.docId))groups.set(r.docId,[]);
    groups.get(r.docId).push(r);
  }
  const selected=docs.filter(d=>groups.has(d.id));
  const wb=Workbook.create({defaultFont:'Helvetica Neue'});
  const summary=wb.worksheets.add('文档清单'), detail=wb.worksheets.add('章节清单');
  const color=wiki?'#D3EEE8':'#DDEAFB',ink=wiki?'#104B46':'#163E69';
  const letter=j=>String.fromCharCode(65+j);
  function records(s,headers,data,widths,title){
    const last=letter(headers.length-1);
    const region=s.getRange('A1:'+last+(data.length+1));
    const text=x=>typeof x==='string'&&x.startsWith('=')?"'"+x:x;
    region.values=[headers,...data.map(line=>line.map(text))];
    if(data.length){
      const table=s.tables.add(region,true,title);
      table.showFilterButton=true;table.style='TableStyleLight1';table.showBandedRows=false;
    }
    region.format.font={name:'Helvetica Neue',size:10,color:'#253D50'};
    region.format.verticalAlignment='center';region.format.wrapText=true;
    widths.forEach((w,j)=>s.getCell(0,j).format.columnWidth=w);
    data.forEach((line,k)=>{
      const length=line.map((v,j)=>String(v??'').split('\n').reduce((n,str)=>n+Math.max(1,Math.ceil([...str].reduce((count,c)=>count+(c.charCodeAt(0)>127?2:1),0)/(widths[j]*0.86))),0));
      const row=s.getRange('A'+(k+2)+':'+last+(k+2));
      row.format.rowHeight=Math.min(400,Math.max(40,Math.max(...length)*15+10));
      row.format.fill=k%2?'#F2F6F9':'#FFFFFF';
    });
    const head=s.getRange('A1:'+last+'1');
    head.format.font={name:'Helvetica Neue',size:10,bold:true,color:ink};
    head.format.fill=color;head.format.horizontalAlignment='center';head.format.rowHeight=35;
    if(!data.length)s.getRange('B3').values=[['本次没有入选内容']];
    s.freezePanes.freezeRows(1);
  }
  const last=units.length+1,n=selected.length+1;
  records(summary,['文档编号','文档名称',label+' 入选数','总范围数','入选范围','原文件名','来源路径','相同内容的其他路径','内容指纹 SHA-256'],
    selected.map(d=>[d.id,d.name,null,d.units.length,null,path.basename(d.file),d.file,d.aliases.join('\n'),d.sha256]),
    [15,28,22,16,20,36,58,36,43],'SelectedDocuments');
  records(detail,['文档编号','文档名称','章节编号','章节或主题','原文位置',label+' 分数','入选理由','关联条件',wiki?'RAG 入选':'Wiki 入选',...(wiki?['问题价值','提炼增益','复用价值','判断影响','适用边界']:['查阅需求','原文必要性','可定位性','上下文完整','适用范围'])],
    units.map(r=>[r.docId,r.name,r.id,r.title,r.position,null,r[key].reason,r.context,r[other].flag,...r[key].parts]),
    [14,26,14,27,20,20,43,34,17,16,16,16,18,16],'SelectedSections');
  if(units.length){
    summary.getRange('C2:C'+n).formulas=selected.map((d,i)=>["=COUNTIF('章节清单'!$A$2:$A$"+last+",A"+(i+2)+")"]);
    summary.getRange('E2:E'+n).formulas=selected.map((d,i)=>['=IF(C'+(i+2)+'=D'+(i+2)+',"全文","部分章节")']);
    detail.getRange('F2:F'+last).formulas=units.map((r,i)=>['=SUM(J'+(i+2)+':N'+(i+2)+')']);
    for(const area of [summary.getRange('C2:D'+n),detail.getRange('F2:F'+last),detail.getRange('J2:N'+last)]){
      area.format.horizontalAlignment='right';area.setNumberFormat('0');
    }
    for(const area of [summary.getRange('E2:E'+n),detail.getRange('I2:I'+last)])area.format.horizontalAlignment='center';
    for(const area of [summary.getRange('C2:C'+n),detail.getRange('F2:F'+last)]){
      area.format.font={name:'Helvetica Neue',size:10,bold:true,color:ink};
      area.format.fill=wiki?'#E8F7F3':'#EDF4FD';
    }
  }
  wb.recalculate();
  const file=path.join(dest,label+' 入选清单.xlsx');
  await (await SpreadsheetFile.exportXlsx(wb)).save(file);
  const reopened=await SpreadsheetFile.importXlsx(await FileBlob.load(file));
  reopened.recalculate();
  const a=reopened.worksheets.getItemAt(0),b=reopened.worksheets.getItemAt(1);
  assert.equal(a.name,'文档清单');assert.equal(b.name,'章节清单');
  assert.equal(a.tables.items.length,selected.length?1:0);
  assert.equal(b.tables.items.length,units.length?1:0);
  if(units.length){
    const docList=a.getRange('A2:I'+n).values,partList=b.getRange('A2:N'+last).values;
    assert.equal(new Set(docList.map(d=>d[8])).size,selected.length,'文档重复');
    assert.deepEqual(new Set(partList.map(r=>r[0])),new Set(docList.map(d=>d[0])),'章节与文档不对应');
    selected.forEach((d,i)=>{
      assert.equal(docList[i][0],d.id);
      assert.equal(docList[i][8],d.sha256);
      assert.equal(docList[i][2],groups.get(d.id).length);
      assert.equal(docList[i][4],groups.get(d.id).length===d.units.length?'全文':'部分章节');
    });
    units.forEach((r,i)=>{
      const line=partList[i];
      assert.deepEqual([line[0],line[2],line[4],line[5]],[r.docId,r.id,r.position,r[key].score]);
      assert.deepEqual(line.slice(9),r[key].parts);
      assert.equal(line[8],r[other].flag);
    });
  }
  const errors=await reopened.inspect({kind:'match',searchTerm:'#REF!|#DIV/0!|#VALUE!|#NAME\\?|#N/A|#NUM!|#NULL!|#SPILL!|#CALC!',options:{useRegex:true,maxResults:10}});
  console.log(label,selected.length,units.length,errors.ndjson);
  for(const [sheet,area] of [[a,'A1:F'+Math.min(n,5)],[b,'A1:I'+Math.min(last,6)]]){
    console.log((await reopened.inspect({kind:'table',range:sheet.name+'!'+area,include:'values,formulas',tableMaxRows:2,tableMaxCols:6,maxChars:420})).ndjson);
    if(process.env.REVIEW_PREVIEW&&units.length){
      const image=await wb.render({sheetName:sheet.name,range:area,scale:1,format:'png'});
      await fs.writeFile(path.join(process.env.REVIEW_PREVIEW,label+sheet.name+'.png'),new Uint8Array(await image.arrayBuffer()));
    }
  }
  return new Set(units.length?b.getRange('C2:C'+last).values.flat():[]);
}
