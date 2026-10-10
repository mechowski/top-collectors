# Первый запуск на VPS

Профиль рассчитан на старт с 1 vCPU, 2 ГБ ОЗУ и диском 30 ГБ. Используйте Ubuntu 24.04 LTS, Docker Engine с Compose v2, Git и Node.js 24. Docker установите по [официальной инструкции для Ubuntu](https://docs.docker.com/engine/install/ubuntu/). На сервере должны быть доступны `docker compose version` и `node --version`.

## До запуска

1. Направьте A-запись домена на публичный IPv4 сервера. Если есть AAAA-запись, она должна указывать на рабочий IPv6 этого же сервера.
2. Разрешите входящие TCP 80 и 443 в сетевых правилах провайдера и Ubuntu; сохраните доступ к SSH. PostgreSQL и порт приложения наружу не публикуются.
3. Решите, запускаете новую базу или переносите существующую. Для переноса нужны `.env` и проверенная SQL-копия: [порядок восстановления](OPERATIONS.md#проверка-восстановления). Новая база сама не получит настройки, веса и архивы с вашего Mac.

## Новая установка

```bash
git clone https://github.com/mechowski/top-collectors.git
cd top-collectors
node scripts/setup.mjs
```

Сохраните выданный пароль администратора. В созданный `.env` добавьте свой домен без `https://` и точный адрес портала:

```dotenv
DOMAIN=portal.example.ru
APP_ORIGIN=https://portal.example.ru
```

Замените `portal.example.ru` вашим доменом. Сохраните существующие `DB_PASSWORD` и `ADMIN_HASH`. Затем:

```bash
docker compose -f compose.yaml -f deploy/compose.tiny.yaml -f deploy/compose.proxy.yaml up -d --build --wait --wait-timeout 180
curl --fail http://127.0.0.1:3000/api/health
docker compose -f compose.yaml -f deploy/compose.tiny.yaml -f deploy/compose.proxy.yaml ps
```

Ответ готовности — `{"ok":true}`. Откройте домен по HTTPS, войдите в настройки и подключите таблицы. Проверьте рейтинг, отгрузки, закрытый месяц и Excel. Просмотр и скачивание доступны без входа; настройки, изменения и диагностика требуют администратора.

Для диагностики:

```bash
docker compose -f compose.yaml -f deploy/compose.tiny.yaml -f deploy/compose.proxy.yaml logs --tail=100 app proxy
docker stats --no-stream
docker compose exec -T app node scripts/db-status.mjs
```

Профиль ограничивает кэши и использует один worker. Реальное потребление зависит от размера таблиц и одновременных отчётов; начните с наблюдения за памятью и временем ответа.

## После запуска

Настройте резервные копии и перенос копий на другое устройство по [OPERATIONS.md](OPERATIONS.md#ежедневные-резервные-копии). Там же описаны обновление, отдельная ограниченная роль PostgreSQL и проверка восстановления. Роль включается отдельным профилем после подготовки; исходная схема запуска сохраняется для совместимости существующих баз.

## Обновление уже установленного портала

Из того же каталога и с прежним именем Compose-проекта:

```bash
npm run backup
git pull --ff-only origin main
docker compose -f compose.yaml -f deploy/compose.tiny.yaml -f deploy/compose.proxy.yaml up -d --build --wait --wait-timeout 180
curl --fail http://127.0.0.1:3000/api/health
```

Для локального запуска используйте `docker compose up -d --build --wait` и адрес `http://localhost:3000`. На существующей установке сохраняйте `.env` и том базы; повторный `setup` не требуется.
