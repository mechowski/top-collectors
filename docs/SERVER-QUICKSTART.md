# Бутылочница — ежедневный локальный запуск

Инструкция для уже настроенной локальной установки на macOS, Windows или Linux. Первичная установка описана в [LOCAL-SERVER.md](LOCAL-SERVER.md). Для внешнего сервера используйте [VPS-LAUNCH.md](VPS-LAUNCH.md).

## Запуск

Запустите Docker Engine и откройте терминал в корне проекта:

```bash
docker compose up -d
docker compose ps
```

Откройте `http://localhost:3000/#collectors`. Проверка сервера на macOS/Linux:

```bash
curl --fail http://localhost:3000/api/health
```

В PowerShell:

```powershell
Invoke-RestMethod 'http://localhost:3000/api/health'
```

Ожидается `ok: true`. Для обновления данных Google требуется интернет. Независимые установки имеют отдельные базы и настройки; они не синхронизируются автоматически.

Локальная версия открывается на `http://localhost:3000`, серверная через SSH-туннель — на `http://localhost:8080`. Их можно использовать одновременно; останавливать туннель для разработки не требуется.

После изменения исходников пересоберите локальное приложение и обновите страницу:

```bash
docker compose up -d --build app
```

## Журнал и остановка

```bash
docker compose logs --tail=100 app
docker compose stop
```

Остановка сохраняет данные. Команда `docker compose down -v` удаляет том базы и не используется для обычной остановки.

## Обновление

Для установки из Git, без незакоммиченных изменений:

```bash
npm run backup
git pull --ff-only
npm ci
npm test
docker compose up -d --build
```

Сохраняйте `.env`, том PostgreSQL и копии из `backups/`. Повторная команда `setup` не нужна. При использовании дополнительных Compose-профилей сохраняйте полный набор файлов при каждом запуске.
