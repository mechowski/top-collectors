(()=>{
 const message=document.querySelector('[role="status"]');
 const timeout=setTimeout(()=>{message.textContent='Подключение сохранено. Не удалось завершить установку автоматически — откройте приложение повторно в Битрикс24.';},12000);
 try{
  if(!window.BX24)throw Error('SDK unavailable');
  window.BX24.init(()=>{clearTimeout(timeout);message.textContent='«Бутылочница» подключена к вашему Битрикс24.';window.BX24.installFinish();});
 }catch{clearTimeout(timeout);message.textContent='Подключение сохранено. Завершите установку, открыв приложение в Битрикс24.';}
})();
