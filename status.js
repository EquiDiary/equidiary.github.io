// EquiDiary's status page: https://equidiary.github.io. It is served by GitHub, away from Cloudflare
// and from equidiary.com, so that it opens when they do not. How it is published, and how to write
// something on it, is in docs/ops.md, "The status page".
//
// The reader's own browser asks EquiDiary whether it answers, so nothing has to notice an outage and
// post it here. What a person has to say is notice.txt, shown as it was written. What the answers
// come to is look.js; here they are asked for and drawn. Nothing newer than Safari 14 is called: a
// reader of the website may have an older phone than the app takes.
import { EVERY_MS, looker, newsMissing, verdict } from './look.js';
import { WORDS } from './words.js';

const HEALTH = 'https://app.equidiary.com/api/health';
const NOTICE = 'notice.txt';
const WAIT_MS = 10_000; // a server that hangs is as down as one that refuses; the address itself gives its database five seconds
const MAIL = 'support@equidiary.com';
const NAMES = { en: 'English', es: 'Español', de: 'Deutsch', fr: 'Français', nl: 'Nederlands', it: 'Italiano', pt: 'Português', sv: 'Svenska', da: 'Dansk', no: 'Norsk' };
const LANGS = Object.keys(WORDS);

const $ = (id) => document.getElementById(id);

// The app's link names its own language after the #, else the browser's first that we have. Norwegian
// comes as nb or nn, as it does to the app.
const known = (tag) => {
  const code = String(tag).toLowerCase().split('-')[0];
  const lang = code === 'nb' || code === 'nn' ? 'no' : code;
  return LANGS.includes(lang) ? lang : null;
};
const asked = () => [location.hash.slice(1), ...(navigator.languages || [navigator.language])].map(known).find(Boolean) || 'en';

let lang = asked();
const word = (key) => WORDS[lang][key];

// {mail} becomes a link; everything else is text
function sentence(tag, text) {
  const el = document.createElement(tag);
  text.split('{mail}').forEach((part, i) => {
    if (i) el.append(Object.assign(document.createElement('a'), { href: `mailto:${MAIL}`, textContent: MAIL }));
    el.append(part);
  });
  return el;
}

function bullets(texts) {
  const list = document.createElement('ul');
  list.append(...texts.map((text) => sentence('li', text)));
  return list;
}

const HELP = {
  checking: () => [],
  up: () => [sentence('p', word('upHelp'))],
  answers: () => [sentence('p', word('answersHelp'))],
  offline: () => [sentence('p', word('offlineHelp'))],
  down: () => [bullets([word('downOpen'), word('downKept'), word('downFiles'), word('downBlank')])],
  closed: () => [sentence('p', word('closedHelp')), bullets([word('downOpen'), word('downKept'), word('downFiles')])],
};
const MARK = { checking: '', up: '✓ ', answers: '', offline: '? ', down: '✕ ', closed: '✕ ' };

// Each is redrawn only when what it says changes, or a screen reader would read it out every minute
let drawn = '';
let drawnNews = '';
let drawnWarning = '';
function draw(shown) {
  const state = verdict(shown);
  if (drawn !== `${lang} ${state}`) {
    drawn = `${lang} ${state}`;
    $('verdict').dataset.state = state;
    const mark = document.createElement('span');
    mark.textContent = MARK[state];
    mark.setAttribute('aria-hidden', 'true');
    $('verdict-title').replaceChildren(mark, word(state));
    $('verdict-help').replaceChildren(...HELP[state]());
  }

  const news = shown.news || '';
  const warning = newsMissing(shown) ? (news ? word('newsStale') : word('newsUnread')) : '';
  if (drawnWarning !== warning) {
    drawnWarning = warning;
    $('news-warning').textContent = warning;
    $('news-warning').hidden = !warning;
  }
  if (drawnNews !== news) {
    drawnNews = news;
    $('news-text').textContent = news;
    $('news-text').hidden = !news;
  }
  $('news').hidden = !news && !warning;

  const at = state !== 'checking' && shown.at !== null
    ? new Date(shown.at).toLocaleTimeString(lang === 'no' ? 'nb' : lang, { hour: '2-digit', minute: '2-digit' })
    : '';
  $('checked').textContent = at && word('checked').replace('{time}', at);
  $('again').setAttribute('aria-disabled', String(shown.busy));
}

async function read(url) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  const from = Date.now();
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit', signal: stop.signal });
    const text = await res.text();
    // An answer held while the device slept is from before it did
    return Date.now() - from > WAIT_MS + 1000 ? null : { status: res.status, text };
  } catch {
    return null; // no answer, or one the browser will not show us, as Cloudflare's own error page is
  } finally {
    clearTimeout(timer);
  }
}

const looking = looker({
  askEquiDiary: () => read(HEALTH),
  askNotice: () => read(NOTICE),
  pause: (ms) => new Promise((done) => setTimeout(done, ms)),
  now: () => Date.now(),
  draw,
});

// The next look is set by the end of the last, whatever became of it, so that no fault in one is the
// end of them. A page nobody has in front of them looks again when somebody does.
let next;
async function look(fresh) {
  clearTimeout(next);
  let last = true;
  try {
    last = await looking.look(fresh);
  } finally {
    if (last) {
      clearTimeout(next);
      next = setTimeout(() => {
        if (!document.hidden) look();
      }, EVERY_MS);
    }
  }
}

function speak() {
  document.documentElement.lang = lang;
  document.title = `EquiDiary · ${word('title')}`;
  for (const el of document.querySelectorAll('[data-word]')) el.textContent = word(el.dataset.word);
  $('about').replaceWith(Object.assign(sentence('p', word('about')), { id: 'about' }));
  $('language').value = lang;
  draw(looking.shown);
}

$('language').append(...LANGS.map((l) => new Option(NAMES[l], l)));
for (const option of $('language').options) option.lang = option.value;
$('language').addEventListener('change', () => {
  lang = $('language').value;
  history.replaceState(null, '', `#${lang}`);
  speak();
});
addEventListener('hashchange', () => {
  lang = asked();
  speak();
});
$('again').addEventListener('click', () => {
  if (!looking.shown.busy) look(true);
});
// Each of these starts again, dropping a look that was under way: its answers are from before
addEventListener('online', () => look(true));
addEventListener('offline', () => look());
addEventListener('pageshow', (e) => {
  if (e.persisted) look();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) look();
});

speak();
for (const el of document.querySelectorAll('[data-scripted]')) el.hidden = false; // what does nothing without this script
look();
