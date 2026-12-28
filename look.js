// What the status page decides, apart from how it asks and draws (status.js), so that a test can run
// it against stand-in answers (test/no-db/status-page.test.ts).
//
// askEquiDiary and askNotice each make one request and give { status, text }, or null for no answer.
const OK = 'EQUIDIARY_OK';
const CLOSED = 'EQUIDIARY_CLOSED'; // on purpose, while something is repaired: one answer is enough to know it
const TRIES = 2; // a single request lost on a phone is not an outage
const AGAIN_MS = 2_000;
// The Worker gives everyone the answer it last had for five seconds (HEALTH_KEPT_MS in
// src/routes/health.ts), so one that says the database failed is asked again only after them: sooner,
// a single failed read would be heard twice and read as an outage.
export const KEPT_MS = 6_000;
export const EVERY_MS = 60_000;
const STALE_MS = EVERY_MS + 5_000; // a verdict older than this is no longer one

// What the page says. EquiDiary answering is not all of it working, and the owner's news may be that
// it does not, so with news up the page says only what it knows.
export const verdict = ({ state, news }) => (state === 'up' && news ? 'answers' : state);
// An old notice may be out of date even offline. An empty file last time says nothing about today.
export const newsMissing = ({ state, news, unread }) => unread && (!!news || ['up', 'down', 'closed'].includes(state));

export function looker({ askEquiDiary, askNotice, pause, now, draw }) {
  // news is null until this page has read the notice once, and '' where there is none
  const shown = { state: 'checking', at: null, news: null, unread: false, busy: false };
  let run = 0; // the look under way; a newer one makes this one's answers nobody's
  let asks = 0;
  let taken = 0; // the question whose answer is the news on the page
  const show = (change) => {
    Object.assign(shown, change);
    draw(shown);
  };

  async function checkHealth(current) {
    for (let i = 1; ; i++) {
      const got = await askEquiDiary();
      if (!current()) return null;
      if (got && got.status === 200 && got.text.trim() === OK) return 'up';
      if (got && got.text.startsWith(CLOSED)) return 'closed';
      // A readable failure on the last try proves the device is online, even if GitHub is unreachable.
      if (i === TRIES) return got ? 'down' : null;
      await pause(got ? KEPT_MS : AGAIN_MS);
      if (!current()) return null;
    }
  }

  // The owner's news and, this page's host being another company's, whether the reader has a
  // connection at all: true when the host answered, whatever it said.
  async function hostAnswers(current) {
    for (let i = 1; ; i++) {
      const asked = ++asks;
      const got = await askNotice();
      if (!current()) return false;
      if (asked > taken) { // else an older question whose answer came late
        // Only the file itself, or its not being there, changes the news: GitHub refusing (429, a
        // 5xx) says nothing about it, and what is on the page stays. Nor does a failure count as
        // taken, or the news a slow request brings after it would be thrown away
        if (got?.status === 200 || got?.status === 404) {
          taken = asked;
          show({ news: got.status === 200 ? got.text.trim() : '', unread: false });
        } else if (got || i === TRIES) show({ unread: true });
      }
      if (got || i === TRIES) return !!got;
      await pause(AGAIN_MS);
      if (!current()) return false;
    }
  }

  // fresh: whoever asked wants to know about now, so the verdict before this one comes down at once.
  // True when this look came to an end, false when a newer one took its place.
  async function look(fresh = false) {
    const mine = ++run;
    const current = () => run === mine;
    const old = shown.at !== null && now() - shown.at > STALE_MS;
    show({ busy: true, ...(fresh || old ? { state: 'checking' } : {}) });
    // Beside the question to EquiDiary, never behind it: a server that hangs takes 22 seconds to
    // give up on, and the news is wanted most then
    hostAnswers(current);
    let state = await checkHealth(current);
    if (!current()) return false;
    if (!state) {
      // Asked now, since what this page's host answered before EquiDiary failed says nothing of the
      // connection the reader has since lost
      state = (await hostAnswers(current)) ? 'down' : 'offline';
      if (!current()) return false;
    }
    show({ state, at: now(), busy: false });
    return true;
  }
  return { look, shown };
}
