import { boot, flush } from './host.js?v=bbe677c78d2c';
import { t as sqlite3InitModule } from './lib/sqlite3.js';

removeEventListener('error', globalThis.early, true);
const splash = document.getElementById('splash');
const line = document.getElementById('status');

/** Возвращает заставку с объяснением и кнопкой: пустого экрана быть не должно. */
function fail(text) {
  line.textContent = text;
  const again = document.createElement('button');
  again.textContent = 'Открыть заново';
  again.onclick = () => location.reload();
  line.append(document.createElement('br'), again);
  document.body.append(splash);
}

/** Сбой в работающем приложении: оно могло и уцелеть, поэтому только полоска внизу. */
function warn(text) {
  document.getElementById('trouble')?.remove();
  const bar = document.createElement('div');
  bar.id = 'trouble';
  const words = document.createElement('span');
  words.textContent = 'Сбой: ' + text.slice(0, 200);
  const again = document.createElement('button');
  again.textContent = 'Открыть заново';
  again.onclick = () => location.reload();
  const close = document.createElement('button');
  close.textContent = 'Скрыть';
  close.onclick = () => bar.remove();
  bar.append(words, again, close);
  document.body.append(bar);
}

// ---------- Графика ----------
// Айфон отбирает её у страницы, когда не хватает памяти или приложение долго свёрнуто.
// Compose нарисовать себя заново не умеет, поэтому сохраняем данные и открываемся ещё раз.
const drawn = []; // холсты, созданные при запуске
let started = false, leaving = false;
const original = HTMLCanvasElement.prototype.getContext;
HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
  const made = original.call(this, kind, ...rest);
  if (made && kind === 'webgl2' && !this.__watched) {
    this.__watched = true;
    this.addEventListener('webglcontextlost', () => { if (this.isConnected) reopen(); });
    if (!started) drawn.push(made);
  }
  return made;
};

const visible = () => new Promise((done) => {
  const check = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', check);
    done();
  };
  document.addEventListener('visibilitychange', check);
  check();
});

/** Не больше двух раз за минуту, иначе страница открывалась бы по кругу. */
function mayReopen() {
  try {
    const recent = JSON.parse(sessionStorage.getItem('deutsch-reopened') ?? '[]').filter((at) => Date.now() - at < 60000);
    if (recent.length >= 2) return false;
    sessionStorage.setItem('deutsch-reopened', JSON.stringify([...recent, Date.now()]));
    return true;
  } catch { return false; }
}

async function reopen() {
  if (leaving) return;
  leaving = true;
  line.textContent = 'Открываем заново…';
  document.body.append(splash);
  await Promise.race([flush().catch(console.error), new Promise((done) => setTimeout(done, 3000))]);
  await visible();
  if (mayReopen()) location.reload();
  else fail('Айфону не хватает памяти на графику. Закройте лишние приложения.');
}

// Заставка уходит, только когда приложению действительно есть на чём рисовать.
addEventListener('deutsch-started', () => requestAnimationFrame(() => requestAnimationFrame(() => {
  started = true;
  const lost = drawn.splice(0).some((made) => made.canvas.isConnected && made.isContextLost());
  if (lost) return reopen();
  if (!leaving) splash.remove();
})));
addEventListener('error', (event) => {
  if (!event.message || event.message.includes('ResizeObserver')) return;
  if (started) warn(event.message); else fail('Не открылось: ' + event.message);
});
addEventListener('unhandledrejection', (event) => {
  if (!started) fail('Не открылось: ' + (event.reason?.message ?? event.reason));
});

/** Проверка на сборщик мусора в WebAssembly: без него Kotlin в браузере не запускается. */
const modern = () => WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 95, 1, 120, 0]));

async function read(name) {
  if (name.startsWith('dict.db')) return dictionary(name);
  const response = await fetch(name);
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Словарь лежит в своей базе. В имени — версия: новый скачается, а старый уйдёт. */
function shelf() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('deutsch-dictionary', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function onShelf(base, mode, action) {
  return new Promise((resolve, reject) => {
    const change = base.transaction('files', mode);
    const request = action(change.objectStore('files'));
    change.oncomplete = () => resolve(request?.result);
    change.onerror = change.onabort = () => reject(change.error);
  });
}

async function dictionary(name) {
  const base = await shelf().catch(() => null);
  const known = base && await onShelf(base, 'readonly', (files) => files.get(name)).catch(() => null);
  if (known) return new Blob([known]);
  const response = await fetch(name);
  if (!response.ok) throw new Error(`словарь: ${response.status}`);
  const total = Number(response.headers.get('content-length')) || 0;
  const parts = [];
  let got = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) line.textContent = `Загружаем словарь… ${Math.min(100, Math.round(got / total * 100))}%`;
  }
  line.textContent = 'Готовим словарь…';
  const whole = new Blob(parts);
  if (base) {
    try {
      const bytes = await whole.arrayBuffer();
      await onShelf(base, 'readwrite', (files) => { files.clear(); files.put(bytes, name); });
    } catch (error) { console.warn('словарь не сохранён:', error); }
  }
  return whole;
}

try {
  if (!modern()) throw new Error('нужна iOS 18.2 или новее — обновите айфон в Настройках');
  await boot({
    read,
    initSqlite: () => sqlite3InitModule({ print: () => {}, printErr: console.warn }),
    fontNames: ['NotoSans-Regular', 'NotoSans-Medium', 'NotoSans-SemiBold'],
  });
  const script = document.createElement('script');
  script.src = 'app.js?v=bbe677c78d2c';
  script.onerror = () => fail('Приложение не загрузилось. Проверьте интернет.');
  document.body.append(script);
} catch (error) {
  console.error(error);
  fail('Не открылось: ' + error.message);
}
