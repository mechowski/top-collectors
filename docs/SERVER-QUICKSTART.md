# Запуск Смены: Mac и домашний ПК

Два отдельных сценария ручного запуска. Проект находится в ветке `feature/local-server`; Docker Desktop, файл `.env` и база уже настроены. Первичная настройка и восстановление: [LOCAL-SERVER.md](LOCAL-SERVER.md).

## 1. Локальный запуск на Mac

Для работы вне дома запустите собственную локальную копию. Откройте Docker Desktop и дождитесь его готовности. В Terminal перейдите в папку проекта (подставьте свой путь):

```bash
cd "/путь/к/top-collectors"
docker compose up -d
docker compose ps
```

`cd` выбирает папку проекта, `up -d` запускает приложение и базу в фоне, `ps` показывает состояние: приложение — `Up`, база — `healthy`.

Для локальной работы в `compose.yaml` должно быть:

```yaml
APP_ORIGIN: http://localhost:3000
```

Если меняли адрес, примените настройку:

```bash
docker compose up -d app
```

Откройте http://localhost:3000. Проверка готовности:

```bash
curl http://localhost:3000/api/health
```

Ожидаемый ответ содержит `"ok":true`. Туннель на Mac не нужен. Для чтения новых данных Google Таблиц требуется интернет; сохранённый архив находится в локальной базе.

**Базы на Mac и ПК отдельные:** настройки, веса, отметки приезда и архив не синхронизируются автоматически. Изменения настроек на Mac не меняют домашний сервер. Для переноса данных используйте резервную копию по инструкции LOCAL-SERVER.md. Если нужна именно домашняя версия с её настройками, открывайте ссылку Tuna, пока ПК работает.

## 2. Запуск полноценного сервера на ПК через Tuna

На Windows откройте Docker Desktop и дождитесь готовности. В PowerShell выполните:

```powershell
Set-Location 'C:\Users\mechowski\Desktop\top-collectors'
docker compose up -d
docker compose ps
```

Первая команда выбирает проект, вторая запускает сервер и базу в фоне, третья показывает состояние: приложение — `Up`, база — `healthy`.

Проверьте готовность сайта:

```powershell
Invoke-RestMethod 'http://localhost:3000/api/health'
```

Ожидаемый результат — `ok = True`.

Для административных действий через внешний адрес в `compose.yaml` на ПК должно быть:

```yaml
APP_ORIGIN: https://fair-hedgehog-8507.ru.tuna.am
```

После изменения выполните `docker compose up -d app`. Работайте с админ-панелью через этот внешний адрес.

Затем запустите Tuna в PowerShell:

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

В окне ввода укажите логин и пароль просмотра через Tuna, а не пароль администратора сайта. Оставьте PowerShell с туннелем открытым. Не запускайте второй туннель на тот же адрес.

Сайт доступен по постоянной ссылке: https://fair-hedgehog-8507.ru.tuna.am. Проверьте её с телефона через мобильный интернет.

ПК должен быть включён, подключён к интернету и не находиться в режиме сна. При отключении интернета внешний доступ временно пропадает, данные базы сохраняются. После перезагрузки повторите запуск Docker, сервера и Tuna вручную.

## Обновление любой копии

В папке проекта сначала создайте резервную копию (нужен Node.js):

```bash
node server/backup.mjs backup
git switch feature/local-server
git pull --ff-only
docker compose up -d --build
```

Эти команды подходят для Terminal на Mac и PowerShell на ПК. Резервная копия появится в `backups/`; сохраните её и `.env` отдельно от Git. Если Git сообщает о локальном изменении `compose.yaml`, сохраните настройку `APP_ORIGIN` для нужного сценария перед обновлением.

Не запускайте `server/setup.mjs` повторно на уже настроенной копии.

## Остановка и журнал

В папке проекта на любой системе:

```bash
docker compose logs --tail=100 app
docker compose stop
```

Первая команда показывает последние сообщения сервера, вторая останавливает приложение и базу с сохранением данных. На ПК туннель остановите отдельно: Ctrl+C в окне Tuna.

Не выполняйте `docker compose down -v`: флаг `-v` удаляет том базы данных.
