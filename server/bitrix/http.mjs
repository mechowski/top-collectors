const escape=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const safeJson=value=>JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
export const bearerToken=req=>/^Bearer ([a-zA-Z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1];
export function frameHeaders(res,portal){
 res.removeHeader('X-Frame-Options');
 res.setHeader('Content-Security-Policy',`frame-ancestors ${portal}`);
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Cache-Control','no-store');
}
export function bitrixPage(res,{title='Бутылочница',message,status=200,installed=false,portal}){
 if(portal)frameHeaders(res,portal);
 res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});
 res.end(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><link rel="stylesheet" href="/css/styles.css"><script src="/js/theme.js"></script></head><body><main class="container"><h1>${escape(title)}</h1><p role="status">${escape(message)}</p>${installed?'<script src="https://api.bitrix24.com/api/v1/"></script><script src="/js/bitrix-install.js"></script>':''}</main></body></html>`);
}
export async function launchInput(req,url){
 if((req.headers['content-type']||'').split(';')[0]!=='application/x-www-form-urlencoded')throw Object.assign(Error('Ожидаются данные открытия приложения из Битрикс24.'),{status:415});
 let size=0;const chunks=[];
 for await(const chunk of req){size+=chunk.length;if(size>16000)throw Object.assign(Error('Слишком большой запрос'),{status:413});chunks.push(chunk);}
 const form=new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
 for(const key of ['AUTH_ID','APPLICATION_TOKEN','member_id','DOMAIN'])if(form.getAll(key).length>1||url.searchParams.getAll(key).length>1)throw Object.assign(Error('Повторные параметры авторизации.'),{status:400});
 if(form.has('DOMAIN')&&url.searchParams.has('DOMAIN')&&form.get('DOMAIN')!==url.searchParams.get('DOMAIN'))throw Object.assign(Error('Адреса портала не совпадают.'),{status:403});
 return {domain:form.get('DOMAIN')||url.searchParams.get('DOMAIN'),memberId:form.get('member_id'),accessToken:form.get('AUTH_ID'),applicationToken:form.get('APPLICATION_TOKEN')};
}
export async function bitrixEntry(req,res,url,{bitrix,assets}){
 const portal=bitrix?.enabled?bitrix.config.portal:undefined;
 try{
  if(!['GET','POST'].includes(req.method))throw Object.assign(Error('Метод не поддерживается'),{status:405});
  if(!bitrix?.enabled)return bitrixPage(res,{message:'Страница приложения подготовлена. Ожидается настройка подключения к Битрикс24. Обычный сайт продолжает работать.'});
  if(req.method==='GET')return bitrixPage(res,{message:'Откройте «Бутылочницу» из списка приложений вашего Битрикс24.',portal});
  if(req.method!=='POST')throw Object.assign(Error('Метод не поддерживается'),{status:405});
  if(req.headers.origin&&req.headers.origin!==portal)throw Object.assign(Error('Этот источник открытия приложения не разрешён.'),{status:403});
  const input=await launchInput(req,url);
  if(url.pathname==='/bitrix/install'){
   await bitrix.install(input);
   return bitrixPage(res,{title:'Приложение подключено',message:'«Бутылочница» установлена. Завершаем установку в Битрикс24…',installed:true,portal});
  }
  const session=await bitrix.open(input),asset=await assets.get('index.html');
  const html=asset.file.replace('<body ', '<body data-bitrix-frame="true" ').replace('<head>','<head><link rel="stylesheet" href="css/bitrix.css">').replace('<script src="js/local-client.js">',`<script id="bitrix-session" type="application/json">${safeJson(session)}</script><script src="https://api.bitrix24.com/api/v1/"></script><script src="js/bitrix-client.js"></script><script src="js/local-client.js">`).replace(/(src|href)="(js|css|fonts|assets)\//g,'$1="/$2/');
  frameHeaders(res,portal);res.writeHead(200,{'Content-Type':asset.type});res.end(html);
 }catch(error){
  if(!error.status)console.error('Битрикс24: не удалось открыть приложение.');
  bitrixPage(res,{title:'Не удалось открыть приложение',message:error.status?error.message:'Не удалось подключить приложение. Обратитесь к администратору.',status:error.status||500,portal});
 }
}
