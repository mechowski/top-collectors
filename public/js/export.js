function xlsxWorkbook(sheets) {
  const enc=new TextEncoder(),files=[];
  const xml=v=>String(v??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
  const col=i=>{let s='';for(i++;i;i=Math.floor((i-1)/26))s=String.fromCharCode(65+(i-1)%26)+s;return s;};
  const add=(name,text)=>files.push({name:enc.encode(name),data:enc.encode(text)});
  add('[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  add('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  add('xl/workbook.xml',`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s,i)=>`<sheet name="${xml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  add('xl/_rels/workbook.xml.rels',`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')}</Relationships>`);
  add('xl/styles.xml',`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="0"/></numFmts><fonts count="4"><font><sz val="11"/><color rgb="FF19263D"/><name val="Calibri"/></font><font><b/><sz val="18"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF315AF2"/><name val="Calibri"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF19263D"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF315AF2"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF0F4FA"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="0" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="3" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="164" fontId="3" fillId="4" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((s,i)=>{
    const last=col(s.rows[4].length-1),end=s.rows.length;
    const data=s.rows.map((row,r)=>`<row r="${r+1}" ht="${r===0?38:r===4?42:r===3?Math.min(150,Math.max(34,Math.ceil(String(s.rows[3][0]).length/90)*15)):26}" customHeight="1">${row.map((v,c)=>{
      const formula=v&&typeof v==='object'&&typeof v.formula==='string',numeric=typeof v==='number'&&Number.isFinite(v)||formula;
      const style=r===0?1:r<4?2:r===4?3:c===s.averageColumn?(r%2?6:7):(r%2?4:5);
      const cell=`<c r="${col(c)}${r+1}" s="${style}"`;
      return numeric?`${cell}>${formula?`<f>${xml(v.formula)}</f>`:''}<v>${formula?v.value:v}</v></c>`:`${cell} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    }).join('')}</row>`).join('');
    add(`xl/worksheets/sheet${i+1}.xml`,`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${end}"/><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="13" customWidth="1"/><col min="2" max="2" width="36" customWidth="1"/><col min="3" max="${s.rows[4].length}" width="22" customWidth="1"/></cols><sheetData>${data}</sheetData><autoFilter ref="A5:${last}${s.dataEndRow??end}"/><mergeCells count="4"><mergeCell ref="A1:${last}1"/><mergeCell ref="B2:${last}2"/><mergeCell ref="B3:${last}3"/><mergeCell ref="A4:${last}4"/></mergeCells><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`);
  });
  const crcTable=xlsxWorkbook.crcTable||(xlsxWorkbook.crcTable=Uint32Array.from({length:256},(_,n)=>{let c=n;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);return c>>>0;}));
  const crc=data=>{let c=0xffffffff;for(const b of data)c=(c>>>8)^crcTable[(c^b)&255];return(c^0xffffffff)>>>0;};
  const chunks=[],central=[];let offset=0,centralSize=0;
  const header=(size)=>{const bytes=new Uint8Array(size);return{bytes,v:new DataView(bytes.buffer)};};
  for(const f of files){const sum=crc(f.data),h=header(30);h.v.setUint32(0,0x04034b50,true);h.v.setUint16(4,20,true);h.v.setUint16(6,0x800,true);h.v.setUint32(14,sum,true);h.v.setUint32(18,f.data.length,true);h.v.setUint32(22,f.data.length,true);h.v.setUint16(26,f.name.length,true);chunks.push(h.bytes,f.name,f.data);
    const c=header(46);c.v.setUint32(0,0x02014b50,true);c.v.setUint16(4,20,true);c.v.setUint16(6,20,true);c.v.setUint16(8,0x800,true);c.v.setUint32(16,sum,true);c.v.setUint32(20,f.data.length,true);c.v.setUint32(24,f.data.length,true);c.v.setUint16(28,f.name.length,true);c.v.setUint32(42,offset,true);central.push(c.bytes,f.name);centralSize+=46+f.name.length;offset+=30+f.name.length+f.data.length;
  }
  const end=header(22);end.v.setUint32(0,0x06054b50,true);end.v.setUint16(8,files.length,true);end.v.setUint16(10,files.length,true);end.v.setUint32(12,centralSize,true);end.v.setUint32(16,offset,true);
  const all=[...chunks,...central,end.bytes],out=new Uint8Array(offset+centralSize+22);let pos=0;for(const b of all){out.set(b,pos);pos+=b.length;}return out;
}
// Export-only order statistics. Score and dashboard calculations are untouched.
function reportOrderRanges(type) {
  const main=mainPeriodDates(type).map(sheetName),waybill=wholesalePeriod(type);
  const requiredSheets=[...new Set(requiredWaybillDates(type).map(date=>`Путевой лист ${MONTH_NAMES[date.getMonth()]}`))];
  return {main,waybill:{start:sheetName(waybill.start),end:sheetName(waybill.end),requiredSheets}};
}
function reportOrderColumn(headers) {
  const exact=headers.map(headerKey).map((key,index)=>key==='код'?index:-1).filter(index=>index>=0);
  const aliases=headers.map(headerKey).map((key,index)=>/^(номер заказа|№ заказа|заказ|номер|id заказа|order id)$/.test(key)?index:-1).filter(index=>index>=0);
  const matches=exact.length?exact:aliases;
  if(!matches.length)return -1;
  if(matches.length!==1)throw Error('Не найден однозначный столбец ID заказа («Код» / «Номер заказа»).');
  return matches[0];
}
function collectReportOrders(config,ranges,mainSheets,waybillParts,readWarnings=[]) {
  const sections={main:{people:new Map(),ids:new Set(),warnings:[]},wholesale:{people:new Map(),total:0,warnings:[]}};
  const names=new Map();
  const warn=(keys,message)=>keys.forEach(key=>sections[key]?.warnings.push(message));
  const add=(key,name,id)=>{const section=sections[key],person=personKey(name);if(!names.has(person))names.set(person,name);if(!section.people.has(person))section.people.set(person,new Set());section.people.get(person).add(id);section.ids.add(id);};
  for(const sheet of mainSheets){
    if(!ranges.main.includes(sheet.date)||!sheet.rows.some(row=>row.some(cell=>String(cell??'').trim())))continue;
    try{
      const headers=sheet.headers,reference=config.columnHeaders||[];
      const name=mappedColumn(headers,config.nameCol,reference,[/фио.*сбор/,/сборщик/,/^фио$/,/^фамилия$/]);
      const status=mappedColumn(headers,config.statusCol,reference,[/^статус$/]);
      const assembled=sheet.rows.filter(row=>{
        const employee=displayName(row[name]);
        return employee&&!isGarbageCollectorName(employee)&&employee!=='—'&&norm(employee)!=='фио'&&norm(row[status])==='собран';
      });
      if(!assembled.length)continue;
      const code=reportOrderColumn(headers);
      if(code<0)continue;
      for(const row of assembled){
        const employee=displayName(row[name]);
        const id=String(row[code]??'').trim();
        if(!id)continue;
        add('main',employee,id);
      }
    }catch(error){warn(['main'],`ИМ: ${sheet.date} — ${error.message}`);}
  }
  const dateValue=value=>{const [d,m,y]=value.split('.').map(Number);return new Date(y,m-1,d).getTime();};
  const start=dateValue(ranges.waybill.start),end=dateValue(ranges.waybill.end),parts=[];
  for(const {name:sheetNameValue,sheet} of waybillParts){
    if(!sheet.rows.length)continue;
    try{
      const headers=sheet.headers,reference=config.wholesaleColumnHeaders||[];
      const name=mappedColumn(headers,config.wholesaleNameCol,reference,[/^фио$/,/фио/,/^фамилия$/,/сборщик/]);
      const quantity=mappedColumn(headers,config.wholesaleQtyCol,reference,[/кол-?во.*шт/,/количество.*шт/]);
      const type=mappedColumn(headers,config.fbsTypeCol,reference,[/^тип/,/тип.*сбор/]);
      const status=mappedColumn(headers,'',[],[/^статус$/]);
      const records=[];let date=null;
      for(const row of sheet.rows){
        const marker=parseDateMarker(row[name])||(parseQty(row[quantity])<=0?row.map(parseDateMarker).find(Boolean):null);
        if(marker){date=marker;continue;}
        if(!date||date.getTime()<start||date.getTime()>end)continue;
        const employee=displayName(row[name]);
        if(!employee||isGarbageCollectorName(employee)||employee==='—'||norm(employee)==='фио'||isFbsType(row[type]))continue;
        records.push({date:new Date(date),employee,assembled:norm(row[status])==='собран'});
      }
      parts.push({name:sheetNameValue,orders:records});
    }catch(error){warn(['wholesale'],`${sheetNameValue}: ${error.message}`);}
  }
  // Use the same boundary-month ownership as the existing waybill calculations.
  for(const row of parts.length?mergeWaybillRows(parts,'orders'):[]){
    if(!row.assembled)continue;
    const person=personKey(row.employee),section=sections.wholesale;
    if(!names.has(person))names.set(person,row.employee);
    section.people.set(person,(section.people.get(person)||0)+1);section.total++;
  }
  readWarnings.forEach(warning=>{
    // An uncreated future waybill does not make current order counts unknown.
    // Preserve failures of required sources and errors other than absence.
    if(warning.sheet&&[400,404].includes(warning.status)&&ranges.waybill.requiredSheets&&!ranges.waybill.requiredSheets.includes(warning.sheet))return;
    warn(warning.sections,warning.message);
  });
  const main={people:Object.fromEntries([...sections.main.people].map(([person,ids])=>[person,ids.size])),total:sections.main.ids.size,warnings:[...new Set(sections.main.warnings)]};
  const wholesale={people:Object.fromEntries(sections.wholesale.people),total:sections.wholesale.total,warnings:[...new Set(sections.wholesale.warnings)]};
  const people=new Map(Object.entries(main.people));
  for(const [person,count] of Object.entries(wholesale.people))people.set(person,(people.get(person)||0)+count);
  return {main,wholesale,summary:{people:Object.fromEntries(people),total:main.total+wholesale.total,warnings:[...new Set([...main.warnings,...wholesale.warnings])]},names:Object.fromEntries(names)};
}
function appendOrderOnlyEmployees(sheet,report,key) {
  const sections=key==='summary'?['main','wholesale']:[key];
  const candidates=new Set(sections.flatMap(section=>{
    const stats=report?.[section];
    return stats&&!stats.warnings.length?Object.keys(stats.people).filter(person=>stats.people[person]>0):[];
  }));
  const employees=new Set(sheet.rows.slice(5).filter(row=>row.length>1).map(row=>personKey(row[1])));
  const missing=[...candidates].filter(person=>!employees.has(person));
  if(!missing.length)return;
  // Existing rankings deliberately ignore zero-quantity waybill rows. Include
  // those collectors only in the file, with every old metric left at zero.
  sheet.rows=sheet.rows.filter((row,index)=>index<5||row.length>1);
  const name=person=>report?.names&&Object.hasOwn(report.names,person)?report.names[person]:person;
  missing.sort((a,b)=>name(a).localeCompare(name(b),'ru'));
  for(const person of missing){
    const row=Array(sheet.rows[4].length).fill(0),number=sheet.rows.length+1;
    row[0]=sheet.rows.length-4;row[1]=name(person);
    if(sheet.averageColumn!=null){
      const denominator=key==='main'?'F':'D';
      row[sheet.averageColumn]={formula:`IF(${denominator}${number}>0,C${number}/${denominator}${number},0)`,value:0};
    }
    sheet.rows.push(row);
  }
}
function appendReportOrders(sheets,report) {
  const names={'Общий рейтинг':'summary','ИМ':'main','Опт':'wholesale','ФБС':'fbs'};
  for(const sheet of sheets){
    const key=names[sheet.name];
    if(key==='fbs')continue;
    appendOrderOnlyEmployees(sheet,report,key);
    const columns=key==='summary'?[
      {key:'main',label:'Собрано ИМ (уникальных заказов)'},
      {key:'wholesale',label:'Собрано ОПТ (строк «Собран»)'},
      {key:'summary',label:'Всего собрано заказов (ИМ + ОПТ)'}
    ]:[{key,label:key==='main'?'Собрано уникальных заказов':'Собрано ОПТ (строк «Собран»)'}];
    const firstColumn=sheet.rows[4].length,warnings=[];
    for(const [index,column] of columns.entries()){
      const stats=report?.[column.key],known=stats&&!stats.warnings.length;
      sheet.rows[4].push(column.label);
      for(const row of sheet.rows.slice(5))if(row.length>1)row[firstColumn+index]=known?(Object.hasOwn(stats.people,personKey(row[1]))?stats.people[personKey(row[1])]:0):'—';
      column.total=known?stats.total:'—';
      warnings.push(...(stats?.warnings||['Количество собранных заказов недоступно для этого сохранённого отчёта.']));
    }
    sheet.dataEndRow=sheet.rows.length;
    const footer=Array(sheet.rows[4].length).fill('');footer[0]=key==='main'?'Всего собрано уникальных заказов':'Всего собрано заказов';
    columns.forEach((column,index)=>footer[firstColumn+index]=column.total);sheet.rows.push(footer);
    if(warnings.length)sheet.rows[3][0]+=' Собранные заказы: '+[...new Set(warnings)].join(' ');
  }
  return sheets;
}
async function readReportOrders(type,config,scope,category) {
  const ranges=reportOrderRanges(type),waybillNames=wholesaleSheetNames(wholesalePeriod(type)),mainSheets=[],waybillParts=[],warnings=[];
  const needsMain=scope==='all'||category==='summary'||category==='main';
  const needsWaybill=scope==='all'||category==='summary'||category==='wholesale';
  async function read(url,name,sections){
    try{
      const cached=sections.includes('main')?readSheetCache(url,name):readWholesaleCache(url,name);
      if(cached?.data)return {...cached.data,allRows:[cached.data.headers,...cached.data.rows]};
      const text=await fetchCsv(url,name);const rows=parseCsv(text);return {headers:rows[0]||[],rows:rows.slice(1),allRows:rows};}
    catch(error){if(sections.includes('wholesale')||![400,404].includes(error.status))warnings.push({sections,sheet:sections.includes('wholesale')?name:undefined,status:error.status,message:`${name}: не удалось прочитать данные заказов.`});return null;}
  }
  const jobs=[];
  if(needsMain&&config.sheetUrl)for(const date of ranges.main)jobs.push(async()=>{const sheet=await read(config.sheetUrl,date,['main']);if(sheet)mainSheets.push({...sheet,date});});
  if(needsWaybill&&config.wholesaleSheetUrl)for(const name of waybillNames)jobs.push(async()=>{
    const sheet=await read(config.wholesaleSheetUrl,name,['wholesale']);if(!sheet)return;
    const index=sheet.allRows.findIndex(row=>row.map(headerKey).some(h=>/фио/.test(h))&&row.map(headerKey).some(h=>/кол-?во.*шт|количество.*шт/.test(h)));
    if(index>=0){sheet.headers=sheet.allRows[index];sheet.rows=sheet.allRows.slice(index+1);}waybillParts.push({name,sheet});
  });
  let next=0;
  await Promise.all(Array.from({length:Math.min(4,jobs.length)},async()=>{while(next<jobs.length)await jobs[next++]();}));
  return collectReportOrders(config,ranges,mainSheets,waybillParts,warnings);
}

function exportWarnings(category,type) {
  const warnings=[];
  if(state.lastError)warnings.push('Неполные или устаревшие данные: '+state.lastError);
  const sections=category==='summary'?['main','wholesale','fbs']:[category];
  for(const section of sections){
    const configured=section==='main'?state.config.sheetUrl:state.config.wholesaleSheetUrl;
    if(configured&&!state.dashboard?.[section]?.[type])warnings.push({main:'ИМ',wholesale:'Опт',fbs:'ФБС'}[section]+': раздел не загружен.');
  }
  return warnings;
}
function exportStatsSheets(scope,category,type) {
  const range=selectedRange(type),updated=state.lastLoadedAt?new Date(state.lastLoadedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'}):'Нет обновления';
  const definitions={summary:{name:'Общий рейтинг',root:`peopleOverall${type[0].toUpperCase()+type.slice(1)}`,row:'.people-overall-row',headers:['Место','Сотрудник','Общие баллы','Доля, %']},main:{name:'ИМ',root:periods[type].rows,row:'.row',headers:['Место','Сотрудник','Собрано','Помол','Баллы с весами']},wholesale:{name:'Опт',root:wholesalePeriods[type].rows,row:'.wholesale-row',headers:['Место','Сотрудник','Количество, шт.']},fbs:{name:'ФБС',root:fbsPeriods[type].rows,row:'.wholesale-row',headers:['Место','Сотрудник','Количество, шт.']}};
  const number=text=>Number(String(text).replace(/[\s\u00a0%]/g,'').replace(',','.'));
  return (scope==='all'?Object.keys(definitions):[category]).map(key=>{
    const warnings=exportWarnings(key,type);
    const d=definitions[key],actual=key==='wholesale'||key==='fbs'?wholesalePeriod(type):range;
    let data=key==='summary'?(window.getPeopleStats?.(type)||[]):state.dashboard?.[key]?.[type]?.data||[];
    if(type==='month')data=monthlyRanking(data,key==='summary'?'total':key==='main'?'assembled':'qty');
    const total=data.reduce((sum,row)=>sum+(row.total||0),0);
    const monthly=type==='month';
    const headers=monthly?(key==='summary'?['Место','Сотрудник','Общие баллы','Смены','Баллов за смену']:key==='main'?[...d.headers,'Смены','Заказов за смену']:[...d.headers,'Смены','Шт. за смену']):d.headers;
    const records=data.map((row,index)=>{
      const values=key==='summary'?[index+1,row.name,row.total,...(monthly?[]:[total?row.total/total*100:0])]:key==='main'?[index+1,row.name,row.assembled,row.grinds,row.score]:[index+1,row.name,row.qty];
      if(monthly){const metric=key==='summary'?'total':key==='main'?'assembled':'qty';values.push(row.shifts??0);const r=index+6,numerator='C',denominator=key==='main'?'F':'D';values.push({formula:`IF(${denominator}${r}>0,${numerator}${r}/${denominator}${r},0)`,value:row.shifts?row[metric]/row.shifts:0});}
      return values;
    });
    return {name:d.name,averageColumn:monthly?headers.length-1:null,rows:[[d.name],['Период',`${sheetName(actual.start)} — ${sheetName(actual.end)}`],['Обновлено (МСК)',updated],[[monthly?'Смена — уникальная дата с записями сотрудника. Сортировка по среднему за смену.':'Результаты сборки за выбранный период.',...warnings].join(' ')],headers,...(records.length?records:[[(key==='summary'?!['main','wholesale','fbs'].some(section=>state.dashboard?.[section]?.[type]):!state.dashboard?.[key]?.[type])?'Данные отсутствуют или не загружены':'Нет данных за выбранный период']])]};
  });
}
(() => {
  const button=document.getElementById('downloadStats'),scope=document.getElementById('exportScope');
  let exporting=false;
  let notice=document.getElementById('exportNotice');
  if(!notice){notice=document.createElement('p');notice.id='exportNotice';notice.className='hint';notice.setAttribute('role','status');scope.closest('.export-controls').after(notice);}
  function availability(){
    const type=activePeriodType(),category=document.body.dataset.category;
    if(state.busy)return 'Дождитесь окончания обновления данных.';
    if(!state.dashboard||!isPeriodLoaded(type))return 'Выбранный период ещё не загружен.';
    const sections=scope.value==='all'||category==='summary'?['main','wholesale','fbs']:[category];
    if(!sections.some(key=>state.dashboard?.[key]?.[type]))return 'Нет загруженных данных для этого отчёта.';
    return '';
  }
  function sync(){
    const reason=availability(),categories=scope.value==='all'?['summary','main','wholesale','fbs']:[document.body.dataset.category];
    const warnings=categories.flatMap(category=>exportWarnings(category,activePeriodType()));
    button.disabled=Boolean(reason)||exporting;button.title=reason||(warnings.length?'Скачать доступные данные с предупреждениями':'Скачать Excel');
    notice.hidden=!reason&&!warnings.length;notice.textContent=reason||(warnings.length?'Отчёт будет неполным. Причины указаны в файле.':'');
  }
  button.onclick=async()=>{
    if(exporting||availability()){sync();return;}
    exporting=true;let failed=false;
    try{
      const type=document.body.dataset.period,category=document.body.dataset.category;
      const reportScope=scope.value,config=JSON.parse(JSON.stringify(state.config));
      const sheets=exportStatsSheets(reportScope,category,type);
      const filename=`Статистика_${sheetName(selectedRange(type).start)}_${sheetName(selectedRange(type).end)}.xlsx`;
      button.disabled=true;
      appendReportOrders(sheets,await readReportOrders(type,config,reportScope,category));
      const blob=new Blob([xlsxWorkbook(sheets)],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=filename;document.body.append(a);
      try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }catch(error){failed=true;console.error('Выгрузка отчёта:',error);notice.hidden=false;notice.textContent='Не удалось создать Excel. Попробуйте обновить данные и повторить выгрузку.';}finally{exporting=false;if(failed)button.disabled=Boolean(availability());else sync();}
  };
  scope.addEventListener('change',sync);
  document.addEventListener('dashboard-updated',sync);document.addEventListener('rating-updated',sync);
  document.addEventListener('category-selected',sync);sync();
})();
