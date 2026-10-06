/** Deploy as an Apps Script web app: execute as owner, access anyone.
 * Authorization is enforced here, independently of browser/localStorage roles.
 */
var DRIPS_FIELDS = [
  {key:'type',aliases:['тип']},
  {key:'name',aliases:['наименование','наименование товара']},
  {key:'workshopStock',aliases:['сток цех','кол-во цех','количество цех'],kind:'number',user:true},
  {key:'workshopDate',aliases:['дата сток цех','дата цех','дата'],kind:'date',user:true},
  {key:'workshopAddress',aliases:['адрес цех','сток цех адрес','адрес'],user:true},
  {key:'morningTotal',aliases:['итого на утро'],kind:'number'},
  {key:'remoteStock',aliases:['кол-во дальний','кол во дальний','количество дальний','сток дальний'],kind:'number',private:true},
  {key:'remoteDate',aliases:['дата дальний'],kind:'date',private:true},
  {key:'remoteAddress',aliases:['адрес дальний'],private:true}
];
function doGet(e) {
  var props=PropertiesService.getScriptProperties(),origin=props.getProperty('PORTAL_ORIGIN');
  if(!origin||!e||!e.parameter||e.parameter.origin!==origin||!/^https?:\/\/[^/]+$/.test(origin)||!/^[-\w]{20,80}$/.test(e.parameter.nonce||''))return HtmlService.createHtmlOutput('Адрес портала не разрешён. Проверьте PORTAL_ORIGIN.');
  var template=HtmlService.createTemplateFromFile('Bridge');
  template.originJson=JSON.stringify(origin).replace(/</g,'\\u003c');
  template.nonceJson=JSON.stringify(e.parameter.nonce);
  return template.evaluate().setTitle('Дрипы сток — подключение').setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
function dripsRequest(request) {
  try {
    if(!request||typeof request!=='object')fail_('INVALID','Неверный запрос.');
    var action=request.action;
    if(action==='login')return login_(request);
    if(action==='logout'){if(typeof request.token==='string')CacheService.getScriptCache().remove('session:'+request.token);return {ok:true};}
    var role=role_(request.token);
    if(action==='list')return list_(role);
    if(action==='configure')return configure_(request,role);
    if(action==='update')return update_(request,role);
    fail_('INVALID','Неизвестное действие.');
  }catch(error){return {ok:false,code:error.dripsCode||'SERVER',error:error.dripsCode?error.message:'Не удалось обработать запрос. Проверьте настройки приложения и журнал Apps Script.'};}
}
function fail_(code,message){var error=new Error(message);error.dripsCode=code;throw error;}
function normalize_(value){return String(value==null?'':value).trim().toLowerCase().replace(/ё/g,'е').replace(/\s+/g,' ');}
function digest_(text){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,String(text),Utilities.Charset.UTF_8).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');}
function login_(request) {
  if(request.role!=='admin'&&request.role!=='user')fail_('INVALID','Неизвестная роль.');
  if(typeof request.password!=='string'||request.password.length<1||request.password.length>256)fail_('UNAUTHORIZED','Неверный пароль.');
  var lock=LockService.getScriptLock();if(!lock.tryLock(5000))fail_('BUSY','Попробуйте войти через несколько секунд.');
  try {
    var cache=CacheService.getScriptCache(),key='login-attempts:'+request.role,count=Number(cache.get(key)||0);
    if(count>=10)fail_('RATE_LIMIT','Слишком много попыток. Повторите вход через 5 минут.');
    var props=PropertiesService.getScriptProperties(),password=props.getProperty(request.role==='admin'?'ADMIN_PASSWORD':'USER_PASSWORD');
    if(!password||password.length<12)fail_('CONFIG','Администратор должен настроить пароль роли длиной не менее 12 символов.');
    if(props.getProperty('ADMIN_PASSWORD')===props.getProperty('USER_PASSWORD'))fail_('CONFIG','Пароли сотрудника и администратора должны различаться.');
    var expected=digest_(password),actual=digest_(request.password),difference=0;
    for(var i=0;i<expected.length;i++)difference|=expected.charCodeAt(i)^actual.charCodeAt(i);
    if(difference){cache.put(key,String(count+1),300);fail_('UNAUTHORIZED','Неверный пароль.');}
    cache.remove(key);
    var token=Utilities.getUuid()+Utilities.getUuid();cache.put('session:'+token,request.role,21600);
    var result;
    try{result=list_(request.role);}catch(error){
      if(request.role!=='admin'){cache.remove('session:'+token);throw error;}
      // Allow an authenticated administrator to repair an unavailable source.
      result={ok:true,role:'admin',rows:[],source:source_(),loadError:error.dripsCode?error.message:'Источник недоступен. Проверьте доступ владельца скрипта или сохраните другую ссылку в подключении.'};
    }
    result.token=token;return result;
  }finally{lock.releaseLock();}
}
function role_(token) {
  if(!token)return 'viewer';
  if(typeof token!=='string'||!/^[-\w]{72}$/.test(token))fail_('UNAUTHORIZED','Сеанс завершён. Войдите снова.');
  var role=CacheService.getScriptCache().get('session:'+token);
  if(role!=='admin'&&role!=='user')fail_('UNAUTHORIZED','Сеанс завершён. Войдите снова.');
  return role;
}
function source_(sheet) {
  var props=PropertiesService.getScriptProperties();
  var id=sheet?sheet.getParent().getId():props.getProperty('SPREADSHEET_ID')||'1grMYgcReWRa0TXhF7xTlIao08Im7lytHY-MOwvyP6pk';
  var gid=sheet?sheet.getSheetId():Number(props.getProperty('SHEET_GID')||'1554425948');
  return {id:id,gid:gid,url:'https://docs.google.com/spreadsheets/d/'+id+'/edit?gid='+gid+'#gid='+gid};
}
function sheet_(source) {
  source=source||source_();
  var sheet=SpreadsheetApp.openById(source.id).getSheets().filter(function(s){return s.getSheetId()===source.gid;})[0];
  if(!sheet)fail_('CONFIG','Вкладка склада не найдена. Проверьте ссылку и номер gid.');
  return sheet;
}
function configure_(request,role) {
  if(role!=='admin')fail_('FORBIDDEN','Изменить источник может только администратор.');
  var source=request.source;
  if(!source||typeof source.id!=='string'||!/^[-\w]+$/.test(source.id)||!Number.isSafeInteger(source.gid)||source.gid<0)fail_('INVALID','Неверная ссылка на таблицу.');
  var lock=LockService.getScriptLock();if(!lock.tryLock(10000))fail_('BUSY','Сейчас выполняется другое изменение. Повторите позже.');
  try{
    // Validate access and automatically resolve columns before changing shared settings.
    var data=read_(sheet_(source),true),props=PropertiesService.getScriptProperties();
    props.setProperties({SPREADSHEET_ID:source.id,SHEET_GID:String(source.gid)});
    props.deleteProperty('COLUMN_MAP');props.deleteProperty('HEADER_ROW');
    return list_(role,data);
  }finally{lock.releaseLock();}
}
function schema_(values,automatic) {
  var props=PropertiesService.getScriptProperties(),mapping={};
  try{mapping=JSON.parse(automatic?'{}':props.getProperty('COLUMN_MAP')||'{}');}catch(e){fail_('CONFIG','COLUMN_MAP должен содержать корректный JSON.');}
  var headerRow=Number(automatic?0:props.getProperty('HEADER_ROW')||0),columns;
  function match(row) {
    var result={},used={};
    DRIPS_FIELDS.forEach(function(field){
      var indexes=[];
      if(Object.prototype.hasOwnProperty.call(mapping,field.key)){
        var n=mapping[field.key];if(!Number.isInteger(n)||n<1||n>row.length)fail_('CONFIG','Неверный номер столбца для '+field.key+'.');indexes=[n-1];
      }else row.forEach(function(cell,i){if(field.aliases.indexOf(normalize_(cell))>=0)indexes.push(i);});
      if(indexes.length!==1||used[indexes[0]])return;
      result[field.key]=indexes[0];used[indexes[0]]=true;
    });
    return Object.keys(result).length===DRIPS_FIELDS.length?result:null;
  }
  if(headerRow){
    if(!Number.isInteger(headerRow)||headerRow<1||headerRow>values.length)fail_('CONFIG','HEADER_ROW должен указывать строку заголовков.');
    columns=match(values[headerRow-1]);
  }else for(var i=0;i<Math.min(values.length,20);i++){columns=match(values[i]);if(columns){headerRow=i+1;break;}}
  if(!columns)fail_('SCHEMA','Не удалось однозначно определить 9 столбцов. Проверьте заголовки или настройте HEADER_ROW и COLUMN_MAP в свойствах Apps Script.');
  return {headerRow:headerRow,columns:columns};
}
function version_(values,formulas,sheet){return digest_(JSON.stringify([sheet.getParent().getId(),sheet.getSheetId(),values.map(function(v){return v instanceof Date?v.toISOString():v;}),formulas]));}
function read_(sheet,automatic) {
  var range=sheet.getDataRange(),raw=range.getValues(),display=range.getDisplayValues(),formulas=range.getFormulas();
  return {sheet:sheet,raw:raw,display:display,formulas:formulas,schema:schema_(display,automatic)};
}
function list_(role,data) {
  data=data||read_(sheet_());var fields=DRIPS_FIELDS.filter(function(f){return role==='admin'||!f.private;}),rows=[];
  for(var i=data.schema.headerRow;i<data.raw.length;i++){
    if(!String(data.display[i][data.schema.columns.name]||'').trim())continue;
    var row={row:i+1,version:version_(data.raw[i],data.formulas[i],data.sheet),locked:[]};
    fields.forEach(function(field){var column=data.schema.columns[field.key],raw=data.raw[i][column];
      // Quantities are numeric independent of spreadsheet display formatting.
      row[field.key]=field.kind==='number'&&typeof raw==='number'?raw:field.kind==='date'&&raw instanceof Date?Utilities.formatDate(raw,data.sheet.getParent().getSpreadsheetTimeZone(),'dd.MM.yyyy'):data.display[i][column];
      if(data.formulas[i][column])row.locked.push(field.key);
    });rows.push(row);
  }
  return {ok:true,role:role,rows:rows,source:source_(data.sheet)};
}
function validate_(value,field,sheet) {
  if(field.kind==='number'){
    if(value==='')return '';
    if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)fail_('INVALID','Количество должно быть целым неотрицательным числом.');return value;
  }
  if(typeof value!=='string'||value.length>500)fail_('INVALID','Текст слишком длинный или имеет неверный формат.');
  if(field.kind==='date'){
    if(value==='')return '';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value))fail_('INVALID','Дата должна быть в формате ГГГГ-ММ-ДД.');
    var date;try{date=Utilities.parseDate(value,sheet.getParent().getSpreadsheetTimeZone(),'yyyy-MM-dd');}catch(e){fail_('INVALID','Неверная календарная дата.');}
    if(Utilities.formatDate(date,sheet.getParent().getSpreadsheetTimeZone(),'yyyy-MM-dd')!==value)fail_('INVALID','Неверная календарная дата.');return date;
  }
  if(/^\s*=/.test(value))fail_('INVALID','Ввод формул через портал запрещён.');
  if((field.key==='name'||field.key==='type')&&!value.trim())fail_('INVALID','Тип и наименование не должны быть пустыми.');return value;
}
function update_(request,role) {
  if(role==='viewer')fail_('UNAUTHORIZED','Войдите, чтобы изменить данные.');
  if(!Number.isInteger(request.row)||request.row<2||typeof request.version!=='string'||!request.patch||Array.isArray(request.patch)||typeof request.patch!=='object')fail_('INVALID','Неверный запрос изменения.');
  var keys=Object.keys(request.patch);if(!keys.length||keys.length>DRIPS_FIELDS.length)fail_('INVALID','Нет изменений для сохранения.');
  var lock=LockService.getScriptLock();if(!lock.tryLock(10000))fail_('BUSY','Сейчас выполняется другое изменение. Повторите позже.');
  try{
    var sheet=sheet_(),data=read_(sheet),i=request.row-1;
    if(i<data.schema.headerRow||i>=data.raw.length||!String(data.display[i][data.schema.columns.name]||'').trim())fail_('CONFLICT','Позиция удалена или перемещена. Обновите данные.');
    if(version_(data.raw[i],data.formulas[i],data.sheet)!==request.version)fail_('CONFLICT','Позиция уже изменилась. Закройте окно, обновите данные и повторите изменение.');
    var edits=[];
    keys.forEach(function(key){
      var field=DRIPS_FIELDS.filter(function(f){return f.key===key;})[0];
      if(!field||(role!=='admin'&&!field.user))fail_('FORBIDDEN','Недостаточно прав для изменения поля '+key+'.');
      var column=data.schema.columns[key];
      if(data.formulas[i][column])fail_('FORMULA','Поле рассчитывается формулой. Измените исходные данные в таблице.');
      edits.push({column:column,value:validate_(request.patch[key],field,sheet)});
    });
    // Keep existing formulas and all unrelated cells; apply the row in one write.
    var row=data.raw[i].map(function(value,column){return data.formulas[i][column]||(typeof value==='string'&&value.charAt(0)==='='?"'"+value:value);});
    edits.forEach(function(edit){row[edit.column]=edit.value;});
    sheet.getRange(request.row,1,1,row.length).setValues([row]);SpreadsheetApp.flush();
    return list_(role);
  }finally{lock.releaseLock();}
}
