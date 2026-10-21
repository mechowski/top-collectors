(() => {
  // Only user-approved posts belong here; newest first. This is the site version.
  const releases = [{
    version: '0.2',
    date: '2026-10-21',
    title: 'Удобнее следить за обновлениями',
    changes: [
      {title: 'Список патчей открывается плавно', text: 'Изменившиеся показатели ненадолго подсвечиваются. Заголовки таблиц остаются видимыми при прокрутке.'}
    ]
  }, {
    version: '0.1',
    date: '2026-10-21',
    title: 'Начинаем историю обновлений',
    changes: [
      {title: 'Все обновления под рукой', text: 'Текущая версия и список изменений теперь доступны по нажатию на плашку «Альфа».'}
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
  const panel = root.querySelector('.release-notes-panel');
  let closing;
  root.dataset.expanded = String(root.open);
  trigger.setAttribute('aria-expanded', String(root.open));
  const finishClose = () => {
    clearTimeout(closing);
    closing = undefined;
    if (root.dataset.expanded === 'false') root.open = false;
  };
  const open = (instant = false) => {
    clearTimeout(closing);
    closing = undefined;
    root.toggleAttribute('data-release-instant', instant);
    // Keep the same surface during a reversal: CSS continues from its visible state.
    if (!root.open) {
      root.dataset.expanded = 'false';
      root.open = true;
      panel.getBoundingClientRect();
    }
    panel.inert = false;
    panel.removeAttribute('aria-hidden');
    root.dataset.expanded = 'true';
    trigger.setAttribute('aria-expanded', 'true');
  };
  const close = (restoreFocus = false, instant = false) => {
    if (!root.open) return;
    if (root.dataset.expanded === 'false' && closing !== undefined) {
      if (instant) finishClose();
      if (restoreFocus) trigger.focus();
      return;
    }
    root.toggleAttribute('data-release-instant', instant);
    root.dataset.expanded = 'false';
    trigger.setAttribute('aria-expanded', 'false');
    panel.inert = true;
    panel.setAttribute('aria-hidden', 'true');
    if (restoreFocus) trigger.focus();
    clearTimeout(closing);
    const duration = typeof getComputedStyle === 'function'
      ? parseFloat(getComputedStyle(panel).transitionDuration) * 1000 : 0;
    if (instant || !duration) finishClose();
    else closing = setTimeout(finishClose, duration + 34);
  };
  trigger.addEventListener('click', event => {
    event.preventDefault();
    const instant = event.detail === 0;
    if (root.dataset.expanded === 'true') close(false, instant);
    else open(instant);
  });
  panel.addEventListener('transitionend', event => {
    if (event.target === panel && event.propertyName === 'opacity' && root.dataset.expanded === 'false') finishClose();
  });
  root.querySelector('.release-notes-close').addEventListener('click', event => close(true, event.detail === 0));
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && root.open) {
      event.preventDefault();
      event.stopPropagation();
      close(true, true);
    }
  });
  document.addEventListener('click', event => {
    if (root.open && !root.contains(event.target)) close(false, event.detail === 0);
  });
  root.addEventListener('focusout', event => {
    if (root.contains(event.relatedTarget)) return;
    queueMicrotask(() => {
      if (root.open && !root.contains(document.activeElement)) close(false, document.documentElement.dataset.input === 'keyboard');
    });
  });
})();
