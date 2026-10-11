export function catalogHtml(names) {
  return '<script>var items=[];' + names.map((name, gid) =>
    `items.push({name: ${JSON.stringify(name)}, pageUrl: "/htmlview/sheet?gid=${gid}", gid: "${gid}", initialSheet: false});`
  ).join('') + '</script>';
}

// Preserve existing CSV scenarios, with a separate, explicit tab inventory.
export function withSheetCatalog(fetcher, names) {
  return (url, options) => url.pathname.endsWith('/htmlview')
    ? Promise.resolve(new Response(catalogHtml(names)))
    : fetcher(url, options, names[Number(url.searchParams.get('gid'))]);
}
