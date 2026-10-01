function xlsxWorkbook(sheets) {
  const enc=new TextEncoder(),files=[];
  const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
  const col=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
  const add=(name,text)=>files.push({name:enc.encode(name),data:enc.encode(text)});
  add('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  add('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  add('xl/workbook.xml',`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets></workbook>`);
  add('xl/_rels/workbook.xml.rels',`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`);
  sheets.forEach((s,i)=>add(`xl/worksheets/sheet${i+1}.xml`,`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="10" customWidth="1"/><col min="2" max="2" width="36" customWidth="1"/><col min="3" max="10" width="22" customWidth="1"/></cols><sheetData>${s.rows.map((row,r)=>`<row r="${r+1}">${row.map((v,c)=>typeof v==='number'&&Number.isFinite(v)?`<c r="${col(c)}${r+1}"><v>${v}</v></c>`:`<c r="${col(c)}${r+1}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join('')}</row>`).join('')}</sheetData></worksheet>`));
  const crc=data=>{let c=0xffffffff;for(const b of data){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
  const chunks=[],central=[];let offset=0,centralSize=0;
  const header=(size)=>{const bytes=new Uint8Array(size);return{bytes,v:new DataView(bytes.buffer)};};
  for(const f of files){const sum=crc(f.data),h=header(30);h.v.setUint32(0,0x04034b50,true);h.v.setUint16(4,20,true);h.v.setUint16(6,0x800,true);h.v.setUint32(14,sum,true);h.v.setUint32(18,f.data.length,true);h.v.setUint32(22,f.data.length,true);h.v.setUint16(26,f.name.length,true);chunks.push(h.bytes,f.name,f.data);
    const c=header(46);c.v.setUint32(0,0x02014b50,true);c.v.setUint16(4,20,true);c.v.setUint16(6,20,true);c.v.setUint16(8,0x800,true);c.v.setUint32(16,sum,true);c.v.setUint32(20,f.data.length,true);c.v.setUint32(24,f.data.length,true);c.v.setUint16(28,f.name.length,true);c.v.setUint32(42,offset,true);central.push(c.bytes,f.name);centralSize+=46+f.name.length;offset+=30+f.name.length+f.data.length;
  }
  const end=header(22);end.v.setUint32(0,0x06054b50,true);end.v.setUint16(8,files.length,true);end.v.setUint16(10,files.length,true);end.v.setUint32(12,centralSize,true);end.v.setUint32(16,offset,true);
  const all=[...chunks,...central,end.bytes],out=new Uint8Array(offset+centralSize+22);let pos=0;for(const b of all){out.set(b,pos);pos+=b.length;}return out;
}
function exportStatsSheets(scope,category,type) {
  const range=selectedRange(type),updated=state.lastLoadedAt?new Date(state.lastLoadedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'Нет обновления';
  const definitions={summary:{name:'Общий рейтинг',root:`peopleOverall${type[0].toUpperCase()+type.slice(1)}`,row:'.people-overall-row',headers:['Место','Сотрудник','Общие баллы с корректировками','Доля, %']},main:{name:'ИМ',root:periods[type].rows,row:'.row',headers:['Место','Сотрудник','Собрано','Помол','Баллы с весами']},wholesale:{name:'Опт',root:wholesalePeriods[type].rows,row:'.wholesale-row',headers:['Место','Сотрудник','Количество, шт.']},fbs:{name:'ФБС',root:fbsPeriods[type].rows,row:'.wholesale-row',headers:['Место','Сотрудник','Количество, шт.']}};
  const number=text=>Number(String(text).replace(/[\s\u00a0%]/g,'').replace(',','.'));
  return (scope==='all'?Object.keys(definitions):[category]).map(key=>{
    const d=definitions[key],actual=key==='wholesale'||key==='fbs'?wholesalePeriod(type):range;
    const data=key==='summary'?(window.getPeopleStats?.(type)||[]):state.dashboard?.[key]?.[type]?.data||[];
    const total=data.reduce((sum,row)=>sum+(row.total||0),0);
    const records=data.map((row,index)=>key==='summary'?[index+1,row.name,row.total,total?row.total/total*100:0]:key==='main'?[index+1,row.name,row.assembled,row.grinds,row.score]:[index+1,row.name,row.qty]);
    return {name:d.name,rows:[[d.name],['Период',`${sheetName(actual.start)} — ${sheetName(actual.end)}`],['Обновлено (МСК)',updated],[],d.headers,...(records.length?records:[['Нет данных за выбранный период']])]};
  });
}
(() => {
  const button=document.getElementById('downloadStats');
  function sync(){button.disabled=state.busy||!state.dashboard||!isPeriodLoaded(activePeriodType())||!(state.config.sheetUrl||state.config.wholesaleSheetUrl)||Boolean(state.lastError||window.bonusAmbiguous||window.bonusUnavailable);button.title=button.disabled?'Дождитесь успешной загрузки выбранного периода':'';}
  button.onclick=()=>{
    if(state.busy||!state.dashboard||!isPeriodLoaded(activePeriodType())||state.lastError||window.bonusAmbiguous||window.bonusUnavailable)return;
    const type=document.body.dataset.period,category=document.body.dataset.category;
    const sheets=exportStatsSheets(document.getElementById('exportScope').value,category,type);
    const blob=new Blob([xlsxWorkbook(sheets)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=`Статистика_${sheetName(selectedRange(type).start)}_${sheetName(selectedRange(type).end)}.xlsx`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  document.addEventListener('dashboard-updated',sync);document.addEventListener('rating-updated',sync);sync();
})();
