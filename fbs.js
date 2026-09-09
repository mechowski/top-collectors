const FBS_TYPES=new Set(['озон фбс','вб фбс','яндекс фбс']);
const fbsPeriods={today:{rows:'fbsRowsToday',updated:'fbsUpdatedToday',total:'fbsTotalToday',dot:'fbsDotToday',text:'fbsPeriodToday'},week:{rows:'fbsRowsWeek',updated:'fbsUpdatedWeek',total:'fbsTotalWeek',dot:'fbsDotWeek',text:'fbsPeriodWeek'},month:{rows:'fbsRowsMonth',updated:'fbsUpdatedMonth',total:'fbsTotalMonth',dot:'fbsDotMonth',text:'fbsPeriodMonth'}};

function isFbsType(value){return FBS_TYPES.has(norm(value));}

function fbsByDates(sheetRows,nameIndex,qtyIndex){
  const out=[];let current=null;
  for(const r of sheetRows){
    const marker=r.map(parseDateMarker).find(Boolean);
    if(marker){current=marker;continue;}
    if(!current)continue;
    const type=norm(r[0]);
    if(!isFbsType(type))continue;
    const name=String(r[nameIndex]??'').trim();
    const qty=parseQty(r[qtyIndex]);
    if(name&&qty>0)out.push({date:new Date(current),name,qty});
  }
  return out;
}

function wholesaleByDatesWithoutFbs(sheetRows,nameIndex,qtyIndex){
  const out=[];let current=null;
  for(const r of sheetRows){
    const marker=r.map(parseDateMarker).find(Boolean);
    if(marker){current=marker;continue;}
    if(!current)continue;
    if(isFbsType(r[0]))continue;
    const name=String(r[nameIndex]??'').trim();
    if(!name||norm(name)==='фио')continue;
    const qty=parseQty(r[qtyIndex]);
    if(qty>0)out.push({date:new Date(current),name,qty});
  }
  return out;
}

function calcFbs(rows,start,end){
  const m=new Map();
  for(const r of rows){
    if(r.date<start||r.date>end)continue;
    m.set(r.name,(m.get(r.name)||0)+r.qty);
  }
  return [...m.entries()].map(([name,qty])=>({name,qty})).sort((a,b)=>b.qty-a.qty||a.name.localeCompare(b.name,'ru'));
}

function renderFbs(type,data,loaded){
  const p=fbsPeriods[type],rows=$(p.rows);
  $(p.total).textContent=`${data.length} сборщ.`;
  if(!data.length)rows.innerHTML='<div class="empty">Нет данных</div>';
  else rows.innerHTML=data.map((x,i)=>`<div class="wholesale-row ${i===0?'top1':''}"><div class="rank">${i===0?'🥇 ':i===1?'🥈 ':i===2?'🥉 ':''}${i+1}</div><div class="name" title="${esc(x.name)}">${esc(x.name)}</div><div class="qty">${Number.isInteger(x.qty)?x.qty.toLocaleString('ru-RU'):x.qty.toLocaleString('ru-RU',{maximumFractionDigits:2})}</div></div>`).join('');
  $(p.updated).textContent=`${loaded?'1 лист':'Нет данных'} · ${new Date().toLocaleTimeString('ru-RU')}`;
}

function setFbsDot(type,error){$(fbsPeriods[type].dot).classList.toggle('error',error);}

async function loadFbs(){
  if(!state.config.wholesaleSheetUrl)return;
  const sheet=await fetchWholesaleSheet();
  const nameIndex=validColumn(state.config.wholesaleNameCol,sheet.headers)>=0?Number(state.config.wholesaleNameCol):Number($('wholesaleNameCol').value);
  const qtyIndex=validColumn(state.config.wholesaleQtyCol,sheet.headers)>=0?Number(state.config.wholesaleQtyCol):Number($('wholesaleQtyCol').value);
  if(!Number.isInteger(nameIndex)||!Number.isInteger(qtyIndex))throw Error('columns');
  const rows=fbsByDates(sheet.rows,nameIndex,qtyIndex);
  for(const type of Object.keys(fbsPeriods)){
    const ds=periodDates(type),start=ds[0],end=ds[ds.length-1];
    renderFbs(type,calcFbs(rows,start,end),rows.length>0);
    $(fbsPeriods[type].text).textContent=type==='today'?`Путевой лист · ${sheetName(start)}`:`Путевой лист · ${sheetName(start)} — ${sheetName(end)}`;
    setFbsDot(type,rows.length===0);
  }
}

const originalWholesaleByDates=wholesaleByDates;
wholesaleByDates=wholesaleByDatesWithoutFbs;

const originalLoadAll=loadAll;
async function refreshFbsAfterMainLoad(){
  try{await loadFbs();}catch(e){for(const type of Object.keys(fbsPeriods)){setFbsDot(type,true);$(fbsPeriods[type].updated).textContent='Ошибка чтения';}}
}

const waitForMainLoad=setInterval(()=>{
  if(!state.busy){clearInterval(waitForMainLoad);refreshFbsAfterMainLoad();}
},100);

const fbsRefreshTimer=setInterval(()=>{if(!state.busy)refreshFbsAfterMainLoad();},(Number(state.config.refreshSec)||15)*1000);
