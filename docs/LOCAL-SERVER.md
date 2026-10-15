# Бутылочница — локальная установка и перенос

Локальная установка предназначена для разработки и работы на одном компьютере. Для внешнего размещения используется отдельный [сценарий VPS](VPS-LAUNCH.md).

## Требования

Node.js 24+, Docker Engine с Compose и исходники проекта. На macOS и Windows можно использовать Docker Desktop; на Windows — с WSL 2. Для клонирования закрытого репозитория требуется доступ, предоставленный владельцем проекта.

## Первый запуск

Из корня проекта:

```bash
npm ci
npm run setup
docker compose up -d --build
```

`setup` создаёт `.env` и показывает пароль администратора. Сохраните пароль приватно. Если `.env` уже есть, пропустите `setup`: он не перезаписывает настройки.

Откройте `http://localhost:3000/#collectors`, войдите в настройки администратора и подключите таблицы по [правилам источников](DATA-RULES.md). Настройки независимой статической версии из браузера автоматически не импортируются.

Сайт привязан к `127.0.0.1:3000`, база не публикует порт. `APP_ORIGIN` по умолчанию — `http://localhost:3000`. Для другого порта задайте `APP_PORT` и соответствующий `APP_ORIGIN` в `.env`, затем пересоздайте app. Выключение компьютера или Docker останавливает сайт; серверная база остаётся в томе `smena_data`.

## Резервная копия

При работающей базе:

```bash
npm run backup
```

Копия находится в `backups/`. Перед переносом проверьте её восстановление в отдельной установке. `.env` и SQL передавайте приватно, отдельно от исходников. Копия PostgreSQL не включает Google Таблицы.

## Перенос на другой компьютер

Перенесите исходники, `.env` и проверенную SQL-копию. Установите зависимости командой `npm ci`. Для новой целевой установки:

```bash
docker compose up -d --wait db
```

На macOS/Linux:

```bash
CONFIRM_RESTORE=YES npm run backup -- restore backups/backup.sql
docker compose up -d --build app
```

В PowerShell:

```powershell
$env:CONFIRM_RESTORE = 'YES'
try {
    npm run backup -- restore backups/backup.sql
}
finally {
    Remove-Item Env:CONFIRM_RESTORE -ErrorAction SilentlyContinue
}
docker compose up -d --build app
```

Подставьте имя своей копии. Восстановление заменяет целевые данные. Если целевой app уже работает, сначала остановите его: `docker compose stop app`. При переносе профиля с ограниченной ролью сначала создайте роль через `db-provision`; порядок описан в [VPS-LAUNCH.md](VPS-LAUNCH.md). Для custom `.dump` нужен `pg_restore`, а не SQL-сценарий выше.

Не запускайте `setup` на перенесённом `.env`. После запуска сверяйте настройки, веса, архив, Excel и отметки приезда. Сессии из копии могут оставаться действующими до истечения своего срока.

## Разработка и ежедневная работа

```bash
npm test
npm run build
```

PGlite используется только в проверках, рабочая база — PostgreSQL. Node.js можно запустить напрямую через `npm start`, но нужно отдельно передать `DATABASE_URL`, `ADMIN_HASH` и `APP_ORIGIN`: `.env` автоматически не читается.

Команды запуска, журнала, остановки и обновления — [SERVER-QUICKSTART.md](SERVER-QUICKSTART.md). Устройство кэшей и архивов — [SERVER-ARCHITECTURE.md](SERVER-ARCHITECTURE.md).
