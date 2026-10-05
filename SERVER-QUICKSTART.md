# Быстрый запуск сервера на Windows

Для уже настроенного компьютера: Docker Desktop, проект, файл `.env` и база данных должны быть на месте. Все команды выполняются в PowerShell. Первичная настройка и восстановление базы: [LOCAL-SERVER.md](LOCAL-SERVER.md).

## 1. Запустить сайт

Откройте Docker Desktop и дождитесь готовности Docker. Перейдите в папку проекта:

```powershell
Set-Location 'C:\Users\mechowski\Desktop\top-collectors'
docker compose up -d
docker compose ps
```

Первая команда выбирает папку, вторая запускает сервер и базу в фоне, третья показывает их состояние. У базы должно появиться `healthy`, у приложения — `Up`.

Локально сайт: http://localhost:3000. Проверка готовности:

```powershell
Invoke-RestMethod 'http://localhost:3000/api/health'
```

Ожидаемый результат: `ok = True`. Не запускайте `server/setup.mjs` повторно и не удаляйте существующий `.env`.

## 2. Включить доступ по постоянной ссылке

Если задача автозапуска `Smena-Tuna` уже создана по инструкции, запустите её:

```powershell
Start-ScheduledTask -TaskName 'Smena-Tuna'
Get-ScheduledTask -TaskName 'Smena-Tuna' | Select-Object TaskName, State
```

Ожидаемое состояние — `Running`. Не запускайте второй туннель одновременно.

Если автозапуск ещё не настроен, запустите Tuna вручную с запросом логина и пароля:

```powershell
$credential = Get-Credential -Message 'Логин и пароль доступа через Tuna'
$env:TUNA_BASIC_AUTH = '{0}:{1}' -f $credential.UserName, $credential.GetNetworkCredential().Password
try {
    & 'C:\Users\mechowski\AppData\Local\Microsoft\WinGet\Links\tuna.exe' http 3000 --subdomain=fair-hedgehog-8507 --https-redirect
}
finally {
    Remove-Item Env:TUNA_BASIC_AUTH -ErrorAction SilentlyContinue
}
```

Используйте пароль просмотра через Tuna, а не пароль администратора сайта. При ручном запуске оставьте окно открытым; Ctrl+C останавливает туннель.

Внешняя ссылка: https://fair-hedgehog-8507.ru.tuna.am. Проверьте её на телефоне через мобильный интернет.

Для работы административных действий через эту ссылку в `compose.yaml` должно быть:

```yaml
APP_ORIGIN: https://fair-hedgehog-8507.ru.tuna.am
```

После изменения примените настройку командой `docker compose up -d app`. В репозитории исходное значение — `http://localhost:3000`; на компьютере с туннелем используется внешний адрес.

## 3. Обновить сервер

В папке проекта сначала создайте резервную копию (нужен установленный Node.js):

```powershell
node server/backup.mjs backup
git switch feature/local-server
git pull --ff-only
docker compose up -d --build
```

Копия базы появится в `backups/`. Сохраните её и `.env` отдельно от Git. Если Git сообщает о локальном изменении `compose.yaml`, не сбрасывайте его: сохраните настройку внешнего адреса перед обновлением.

## Полезные команды

```powershell
# Последние сообщения сервера
docker compose logs --tail=100 app

# Остановить сервер и базу, сохранив данные
docker compose stop

# Остановить туннель, запущенный задачей
Stop-ScheduledTask -TaskName 'Smena-Tuna'
```

## После перезагрузки

При включённом автозапуске Docker Desktop и настроенной задаче `Smena-Tuna` сайт и туннель запускаются после входа в Windows. Контейнеры, остановленные вручную, включите командой `docker compose up -d`.

Компьютер должен быть включён, подключён к интернету и не находиться в режиме сна. Отключение интернета временно прерывает внешний доступ; локальные данные остаются в базе. Не выполняйте `docker compose down -v`: это удаляет том базы данных.
