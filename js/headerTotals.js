import Track from './models/Track.js';
import { secondsToClock, secondsWithin, startOfDay, startOfWeek } from './utils.js';

// "Today" and "this week" in the header: the time the bee has spent on all of its tasks
// except the archived ones. Summed up from the time records, so timer resets do not
// matter. Visible on every screen, hence a module of its own rather than a template.
const container = document.querySelector('header .header-totals');

let timer = null;
let userId = 0;
// Stored records of the current week; null until they are loaded.
let records = null;
let paintedDay = null;
let lastRequest = 0;

export function initHeaderTotals(appTimer) {
    timer = appTimer;

    // Everything that changes the records or the set of tasks they are counted for.
    for (const name of ['timer-stopped', 'task-time-updated', 'task-archived', 'tasks-deleted']) {
        document.addEventListener(name, load);
    }
    document.addEventListener('timer-tick', paint);

    // With no timer running there are no ticks, but a new day still starts from zero.
    setInterval(() => {
        if (records && startOfDay().getTime() !== paintedDay) paint();
    }, 1000);
}

// Switches the totals to another bee; 0 (nobody is logged in) hides them.
export async function setHeaderTotalsUser(id) {
    userId = Number(id);
    records = null;
    container.classList.add('d-none');
    await load();
}

async function load() {
    const request = ++lastRequest;
    if (!userId) return;

    try {
        const loaded = await Track.getWeekRecords(userId, startOfWeek());
        // A newer request (or another bee) has taken over meanwhile.
        if (request !== lastRequest) return;

        records = loaded;
        paint();
        container.classList.remove('d-none');
    } catch (error) {
        console.error(error);
    }
}

function paint() {
    if (!records) return;

    const now = new Date();
    const today = startOfDay(now);
    // The stored copy of the running record lags by a few seconds, so the live one from
    // the Timer replaces it.
    const running = timer.getRunningRecord();
    const all = running ? [...records.filter((record) => record.id !== running.id), running] : records;
    const spentSince = (from) => secondsToClock(Math.floor(secondsWithin(all, from, now)));

    container.querySelector('.header-total-today').textContent = spentSince(today);
    container.querySelector('.header-total-week').textContent = spentSince(startOfWeek(now));
    paintedDay = today.getTime();
}
