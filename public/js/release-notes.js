(() => {
  // Only user-approved posts belong here; newest first. This is the site version.
  const releases = [{
    version: '0.1',
    date: '2026-10-21',
    title: 'Начинаем историю обновлений',
    changes: [
      {title: 'Все обновления под рукой', text: 'Текущая версия и список изменений теперь доступны по нажатию на плашку «Альфа».'},
      {title: 'Точнее считаем оптовые заказы', text: 'Заказ попадает в список ожидающих сборку, даже если сборщик ещё не назначен и данные о сборке не заполнены.'},
      {title: 'Вход и сохранение настроек', text: 'Исправили ошибку, которая мешала администратору входить и сохранять настройки на сайте.'},
      {title: 'Готовимся к работе в Битрикс24', text: 'Подготовили приложение для открытия внутри Битрикса. Вход сотрудников появится после подключения портала.'}
    ]
  }];
  const root = document.getElementById('releaseNotes');
  if (!root) return;
  const trigger = root.querySelector('summary');
  document.getElementById('siteVersion').textContent = releases[0].version;
  trigger.setAttribute('aria-label', `Альфа-версия ${releases[0].version}. Список изменений`);
  const log = document.getElementById('releaseNotesLog');
  for (const release of releases) {
    const entry = document.createElement('li');
    entry.className = 'release-entry';
    const meta = document.createElement('div');
    meta.className = 'release-entry-meta';
    const version = document.createElement('strong');
    version.textContent = `Версия ${release.version}`;
    const date = document.createElement('time');
    date.dateTime = release.date;
    date.textContent = new Intl.DateTimeFormat('ru-RU', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}).format(new Date(release.date + 'T12:00:00Z'));
    meta.append(version, date);
    const title = document.createElement('h3');
    title.textContent = release.title;
    const changes = document.createElement('ul');
    for (const change of release.changes) {
      const item = document.createElement('li');
      const heading = document.createElement('h4');
      heading.textContent = change.title;
      const description = document.createElement('p');
      description.textContent = change.text;
      item.append(heading, description);
      changes.append(item);
    }
    entry.append(meta, title, changes);
    log.append(entry);
  }
  const close = (restoreFocus = false) => {
    root.open = false;
    if (restoreFocus) trigger.focus();
  };
  root.querySelector('.release-notes-close').addEventListener('click', () => close(true));
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && root.open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  });
  document.addEventListener('click', event => {
    if (root.open && !root.contains(event.target)) close();
  });
  root.addEventListener('focusout', () => {
    queueMicrotask(() => {
      if (root.open && !root.contains(document.activeElement)) close();
    });
  });
})();
