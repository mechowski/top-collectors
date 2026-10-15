# Бутылочница — документация

Команды выполняются из корня проекта, если не указан другой каталог. Адрес сервера, домен и пути к копиям заменяйте своими значениями.

## Сайт и VPS

- [Описание сайта](PROJECT.md).
- [Запуск и обслуживание VPS](VPS-LAUNCH.md).
- [Приложение внутри Битрикс24](BITRIX24.md).

## Технические инструкции

| Документ | Содержание |
| --- | --- |
| [LOCAL-SERVER.md](LOCAL-SERVER.md) | Локальная установка и перенос базы. |
| [SERVER-QUICKSTART.md](SERVER-QUICKSTART.md) | Ежедневные команды локального запуска. |
| [OPERATIONS.md](OPERATIONS.md) | Диагностика, восстановление и обслуживание. |
| [DATA-RULES.md](DATA-RULES.md) | Источники, формулы, периоды и Excel. |
| [SERVER-ARCHITECTURE.md](SERVER-ARCHITECTURE.md) | Модули сервера, API, хранение и кэши. |
| [SERVER-OPTIMIZATION.md](SERVER-OPTIMIZATION.md) | Ресурсы и дополнительные профили. |
| [FRONTEND-OPTIMIZATION.md](FRONTEND-OPTIMIZATION.md) | Обновления интерфейса, поиск и календарь. |
| [PERFORMANCE.md](PERFORMANCE.md) | Измерение производительности. |
| [Браузерные проверки](../tests/browser/README.md) | Проверки интерфейса в отдельном окружении. |
| [AGENTS.md](../AGENTS.md) | Правила работы с кодом. |
| [CODEX-TOOLS.md](CODEX-TOOLS.md) | Необязательные инструменты разработки. |

Для VPS используется `deploy/vps.sh`. Обычные команды `docker compose` в локальных инструкциях относятся к отдельной локальной установке.
