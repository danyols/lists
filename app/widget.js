// Lists widget for Scriptable (https://scriptable.app)
// Shows one of your lists on your lock screen or home screen.
//
// To show a different list: press and hold the widget → Edit Widget → Parameter → type the list's name.
// This script holds a private, read-only link to your lists. Don't share it.
// To turn it off: in Lists, open the cloud button → "Turn off lock screen widgets".

const SUPABASE_URL = '__SUPABASE_URL__';
const KEY = '__KEY__';
const TOKEN = '__TOKEN__';
const DEFAULT_LIST = '__LIST__';
const APP_URL = '__APP_URL__';

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.cacheDirectory(), 'lists-widget.json');

async function load() {
  try {
    const req = new Request(SUPABASE_URL + '/rest/v1/rpc/widget_lists');
    req.method = 'POST';
    req.headers = { apikey: KEY, 'Content-Type': 'application/json' };
    req.body = JSON.stringify({ p_token: TOKEN });
    req.timeoutInterval = 10;
    const data = await req.loadJSON();
    if (!Array.isArray(data)) throw new Error((data && data.message) || 'Unexpected response');
    fm.writeString(cachePath, JSON.stringify(data));
    return data;
  } catch (e) {
    // No connection: show the last copy we got.
    if (fm.fileExists(cachePath)) return JSON.parse(fm.readString(cachePath));
    throw e;
  }
}

function pick(lists) {
  const want = String(args.widgetParameter || DEFAULT_LIST || '').trim().toLowerCase();
  return lists.find(l => (l.title || '').trim().toLowerCase() === want) || lists[0];
}

const family = config.widgetFamily || 'medium';
const lockScreen = family.startsWith('accessory');
const ink = Color.dynamic(new Color('#111111'), new Color('#f2f2f2'));
const w = new ListWidget();
w.url = APP_URL;
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
if (!lockScreen) {
  w.backgroundColor = Color.dynamic(Color.white(), Color.black());
  w.setPadding(14, 16, 14, 16);
}

function line(text, size, { bold = false, faded = false } = {}) {
  const t = w.addText(text);
  t.font = bold ? Font.boldSystemFont(size) : Font.systemFont(size);
  t.lineLimit = 1;
  if (!lockScreen) t.textColor = ink;
  if (faded) t.textOpacity = 0.55;
  return t;
}

try {
  const lists = await load();
  const list = pick(lists);
  if (!list) throw new Error('No lists yet');
  const title = list.title || 'Untitled';
  const open = (list.items || []).filter(i => !i.done && i.text.trim());

  if (family === 'accessoryInline') {
    // one line next to the clock
    w.addText(open.length ? `${title}: ${open.map(i => i.text).join(', ')}` : `${title}: all done`);
  } else if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    const n = w.addText(String(open.length)); n.font = Font.boldSystemFont(22); n.centerAlignText();
    const t = w.addText(title); t.font = Font.systemFont(9); t.lineLimit = 1; t.centerAlignText();
  } else if (family === 'accessoryRectangular') {
    // three short lines under the clock: name, then the first two things left to do
    line(open.length > 2 ? `${title} · ${open.length}` : title, 14, { bold: true });
    if (!open.length) line('All done', 13, { faded: true });
    for (const i of open.slice(0, 2)) line((i.sub ? '  ◦ ' : '• ') + i.text, 13);
  } else {
    const max = family === 'large' || family === 'extraLarge' ? 13 : 5;
    line(title, 16, { bold: true });
    w.addSpacer(6);
    if (!open.length) line('All done', 14, { faded: true });
    for (const i of open.slice(0, max)) line((i.sub ? '    ◦ ' : '○ ') + i.text, 14);
    if (open.length > max) line(`+${open.length - max} more`, 12, { faded: true });
    w.addSpacer();
  }
} catch (e) {
  line(lockScreen ? 'Lists: can’t load' : 'Couldn’t load your lists. ' + e.message, 12);
}

if (config.runsInWidget) Script.setWidget(w);
else await w.presentMedium();
Script.complete();
