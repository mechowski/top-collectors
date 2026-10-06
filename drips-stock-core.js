/* Shared presentation rules; authorization is always checked by Apps Script. */
(function(root) {
  const fields = [
    {key:'type',label:'Тип',kind:'text'},
    {key:'name',label:'Наименование',kind:'text'},
    {key:'workshopStock',label:'Сток цех',kind:'number',user:true},
    {key:'workshopDate',label:'Дата сток цех',kind:'date',user:true},
    {key:'workshopAddress',label:'Адрес цех',kind:'text',user:true},
    {key:'morningTotal',label:'Итого на утро',kind:'number'},
    {key:'remoteStock',label:'Кол-во дальний',kind:'number',private:true},
    {key:'remoteDate',label:'Дата дальний',kind:'date',private:true},
    {key:'remoteAddress',label:'Адрес дальний',kind:'text',private:true}
  ];
  const normalize = value => String(value ?? '').trim().toLocaleLowerCase('ru-RU').replace(/ё/g,'е');
  function numeric(value) {
    const text=String(value ?? '').replace(/[\s\u00a0]/g,'').replace(',','.');
    if(!text)return null;
    const n=Number(text);return Number.isFinite(n)?n:null;
  }
  function dateInput(value) {
    const text=String(value??'').trim();
    if(/^\d{4}-\d{2}-\d{2}$/.test(text))return text;
    const match=text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    return match?`${match[3]}-${match[2].padStart(2,'0')}-${match[1].padStart(2,'0')}`:'';
  }
  const visibleFields = role => fields.filter(field=>role==='admin'||!field.private);
  const editableFields = role => role==='admin'?fields:role==='user'?fields.filter(field=>field.user):[];
  const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});
  function select(rows,{query='',type='',sort='name',descending=false,role='viewer'}={}) {
    const visible=visibleFields(role),field=visible.find(f=>f.key===sort)||visible[1],q=normalize(query);
    return rows.filter(row=>(!type||row.type===type)&&(!q||visible.some(f=>normalize(row[f.key]).includes(q))))
      .slice().sort((a,b)=>{
        let av=a[field.key],bv=b[field.key];
        if(field.kind==='number'){av=numeric(av);bv=numeric(bv);}
        if(field.kind==='date'){av=dateInput(av)||null;bv=dateInput(bv)||null;}
        const emptyA=av==null||av==='',emptyB=bv==null||bv==='';
        if(emptyA!==emptyB)return emptyA?1:-1;
        const result=field.kind==='number'?(av??0)-(bv??0):collator.compare(String(av??''),String(bv??''));
        return (descending?-result:result)||(a.row-b.row);
      });
  }
  function spreadsheetURL(value) {
    let url;try{url=new URL(String(value).trim());}catch{throw new Error('Укажите ссылку на Google Таблицу.');}
    const match=url.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)(?:\/|$)/);
    const hash=new URLSearchParams(url.hash.slice(1));
    const gid=hash.get('gid')??url.searchParams.get('gid')??'0';
    if(url.protocol!=='https:'||url.hostname!=='docs.google.com'||url.username||url.password||!match||!/^\d+$/.test(gid)||!Number.isSafeInteger(Number(gid)))throw new Error('Нужна ссылка https://docs.google.com/spreadsheets/d/… с номером вкладки gid.');
    return {id:match[1],gid:Number(gid),url:`https://docs.google.com/spreadsheets/d/${match[1]}/edit?gid=${Number(gid)}#gid=${Number(gid)}`};
  }
  root.DripsStock={fields,visibleFields,editableFields,normalize,numeric,dateInput,select,spreadsheetURL};
})(globalThis);
