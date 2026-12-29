import { t } from './i18n.js';
import { APP_VERSION, APP_RELEASE_DATE, releaseHistory } from './version.js';

// Form field length limits (in characters) and the upper bound for goal hours.
export const MAX_NAME_LENGTH = 64;
export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_AIM_HOURS = 9999;

// Single-line text value: line breaks → space, trim the edges.
export function normalizeLine(value) {
    return (value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

// Validates a required single-line field directly in the DOM: normalizes the value,
// shows a message under the field (in the adjacent .field-error-msg) and returns
// the cleaned value, or null if it is empty or too long.
// messages — already-translated strings { empty, tooLong }.
export function validateRequiredLine(input, maxLength, messages) {
    const value = normalizeLine(input.value);
    input.value = value;

    if (!value) {
        input.classList.add('invalid');
        input.nextElementSibling.innerText = messages.empty;
        return null;
    }
    if (value.length > maxLength) {
        input.classList.add('invalid');
        input.nextElementSibling.innerText = messages.tooLong;
        return null;
    }
    return value;
}

// Moves focus to the first (topmost in DOM order) invalid field inside the
// container, so the user can fix it right away. No-op if nothing is invalid.
export function focusFirstInvalid(container) {
    container.querySelector('.invalid')?.focus();
}

// Splits seconds into { h, m, s }.
export function secondsToParts(sec) {
    return {
        s: sec % 60,
        m: Math.floor((sec % 3600) / 60),
        h: Math.floor(sec / 3600),
    };
}

// Formats seconds as a clock "h:mm:ss".
export function secondsToClock(sec) {
    const { h, m, s } = secondsToParts(sec);
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

// Time (current by default) as a string for SQLite: "YYYY-MM-DD HH:MM:SS".
export function toSqlDateTime(date = new Date()) {
    return date.toISOString().slice(0, 19).replace('T', ' ');
}

// Parses a SQLite datetime ("YYYY-MM-DD HH:MM:SS", stored in UTC) into a Date.
export function fromSqlDateTime(value) {
    return new Date(value.replace(' ', 'T') + 'Z');
}

// Local time as the value of <input type="datetime-local">: "YYYY-MM-DDTHH:MM:SS".
export function toDateTimeInput(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
        + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// Reads the value of <input type="datetime-local"> as local time. Returns null for an
// empty, malformed or impossible value (e.g. 2025-02-31, which the Date constructor
// would silently roll over into March).
export function fromDateTimeInput(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec((value ?? '').trim());
    if (!match) return null;

    const [, year, month, day, hours, minutes, seconds] = match.map(Number);
    const date = new Date(year, month - 1, day, hours, minutes, seconds || 0, 0);

    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    if (date.getHours() !== hours || date.getMinutes() !== minutes) return null;

    return date;
}

// Distributes tracked time across the days of the given year. Returns
// { 'YYYY-MM-DD': seconds } for every day of the year (zeros included).
// Tracks are stored in UTC but displayed in the user's local time, so day
// boundaries are computed locally (DST-safe via Date arithmetic); a track that
// crosses local midnight is split between the adjacent days.
export function secondsPerDayOfYear(records, year) {
    const dayKey = (d) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    const result = {};
    const cursor = new Date(year, 0, 1);
    while (cursor.getFullYear() === year) {
        result[dayKey(cursor)] = 0;
        cursor.setDate(cursor.getDate() + 1);
    }

    const yearBegin = new Date(year, 0, 1).getTime();
    const yearEnd = new Date(year + 1, 0, 1).getTime();

    for (const rec of records) {
        const start = new Date(rec.started_at.replace(' ', 'T') + 'Z').getTime();
        const stop = new Date(rec.stopped_at.replace(' ', 'T') + 'Z').getTime();

        let from = Math.max(start, yearBegin);
        const to = Math.min(stop, yearEnd);
        if (from >= to) continue;

        // Walk local day by local day, splitting time at each local midnight.
        while (from < to) {
            const nextMidnight = new Date(from);
            nextMidnight.setHours(0, 0, 0, 0);
            nextMidnight.setDate(nextMidnight.getDate() + 1);
            const dayTo = Math.min(to, nextMidnight.getTime());

            const key = dayKey(new Date(from));
            if (key in result) result[key] += (dayTo - from) / 1000;

            from = dayTo;
        }
    }

    return result;
}

// Local midnight of the given day (today by default).
export function startOfDay(date = new Date()) {
    const result = new Date(date);
    result.setHours(0, 0, 0, 0);
    return result;
}

// Local midnight of the Monday that begins the week of the given day. The only place
// that decides which day a week starts on.
export function startOfWeek(date = new Date()) {
    const result = startOfDay(date);
    result.setDate(result.getDate() - (result.getDay() + 6) % 7);
    return result;
}

// Seconds of the given records that fall inside [from, to) — a record crossing either
// boundary counts only with its inner part.
export function secondsWithin(records, from, to) {
    return records.reduce((acc, rec) => {
        const start = Math.max(fromSqlDateTime(rec.started_at).getTime(), from.getTime());
        const stop = Math.min(fromSqlDateTime(rec.stopped_at).getTime(), to.getTime());
        return acc + Math.max(0, stop - start) / 1000;
    }, 0);
}

// Distributes tracked time of the given records across weekdays (Mon..Sun) and
// hours of day (0..23), over the entire span of each track (no year/period limit).
// Tracks are stored in UTC but displayed in local time, so each track is walked
// local-hour by local-hour (DST-safe via Date arithmetic); every hour segment is
// attributed to the local weekday and local hour of its start.
export function accumulateTrackTime(records) {
    const byWeekday = new Array(7).fill(0);
    const byHour = new Array(24).fill(0);

    for (const rec of records) {
        let from = new Date(rec.started_at.replace(' ', 'T') + 'Z').getTime();
        const to = new Date(rec.stopped_at.replace(' ', 'T') + 'Z').getTime();
        if (from >= to) continue;

        while (from < to) {
            const cursor = new Date(from);
            const nextHour = new Date(cursor);
            nextHour.setMinutes(0, 0, 0);
            nextHour.setHours(nextHour.getHours() + 1);
            const segTo = Math.min(to, nextHour.getTime());

            const seconds = (segTo - from) / 1000;
            const weekday = (cursor.getDay() + 6) % 7; // Monday = 0
            byWeekday[weekday] += seconds;
            byHour[cursor.getHours()] += seconds;

            from = segTo;
        }
    }

    return { byWeekday, byHour };
}

// Formats seconds as a signed clock: negative values get a leading "-".
export function signedSecondsToClock(sec) {
    return (sec < 0 ? '-' : '') + secondsToClock(Math.abs(sec));
}

// Collapses overlapping (and directly touching) time intervals into single ones, so a
// task's stored records never intersect: given { start, stop } Dates in any order, it
// returns them sorted oldest first as `merged`, plus `mergedCount` — how many of the
// given intervals disappeared into their neighbours. The input is left untouched.
export function mergeTimeIntervals(intervals) {
    const sorted = [...intervals].sort((a, b) => a.start - b.start);
    const merged = [];
    let mergedCount = 0;

    for (const interval of sorted) {
        const last = merged[merged.length - 1];

        if (last && interval.start <= last.stop) {
            if (interval.stop > last.stop) last.stop = interval.stop;
            mergedCount++;
        } else {
            merged.push({ start: interval.start, stop: interval.stop });
        }
    }

    return { merged, mergedCount };
}

export function notify(title, message, level) {
    if (!['info', 'success', 'warning', 'critical'].includes(level)) {
        level = 'info';
    }
    
    let lastNotificationBottom = 0;
    const notifications = document.querySelectorAll('.notification');
    
    if (notifications.length) {
        const lastNotification = notifications[notifications.length - 1];
        lastNotificationBottom = lastNotification.getBoundingClientRect().bottom;
    }
    
    const el = document.createElement('div');
    el.className = 'pt-1 pb-2 px-2 notification notification-' + level;
    el.style.position = 'fixed';
    el.style.width = '350px';
    // A minimum, not a fixed height: a long message grows the box instead of
    // spilling out of its bottom edge.
    el.style.minHeight = '80px';
    el.style.borderRadius = '5px';
    el.style.top = lastNotificationBottom + 30 + 'px';
    el.style.right = '30px'
    el.style.opacity = '0.0';
    el.style.fontSize = '90%';
    el.style.boxShadow = '0 0 10px black';
    
    if (level === 'info') {
        el.classList.add('bg-dark-subtle');
    }
    if (level === 'success') {
        el.classList.add('bg-success');
        el.classList.add('text-light');
    }
    if (level === 'warning') {
        el.classList.add('bg-warning');
    }
    if (level === 'critical') {
        el.classList.add('bg-danger');
        el.classList.add('text-light');
    }
    
    const progress = document.createElement('div');
    progress.style.position = 'absolute';
    progress.style.left = '0';
    progress.style.bottom = '0';
    progress.style.height = '4px';
    progress.style.width = '100%';
    progress.style.backgroundColor = 'black';
    progress.style.opacity = '0.2';
    
    el.innerHTML = `<p class="m-0"><strong>${title}</strong></p><p class=" m-0">${message}</p>`;
    el.append(progress);
    
    document.body.append(el);
    
    let opacity = 0;
    const showInterval = setInterval(() => {
        if (opacity >= 90) {
            clearInterval(showInterval);
        } else {
            el.style.opacity = '0.' + opacity.toString().padStart(2, '0');
            opacity += 1;
        }
    }, 5);
    
    let progressWidth = 100.0;
    const progressInterval = setInterval(() => {
        if (progressWidth <= 0) {
            clearInterval(progressInterval);
            hide();
        } else {
            progressWidth -= 0.2;
            progress.style.width = progressWidth + '%';
        }
    }, 10);
    
    const positionInterval = setInterval(() => {
        if (!el.isConnected) {
            clearInterval(positionInterval);
        }
        
        const elRect = el.getBoundingClientRect();
        const elPrev = el.previousElementSibling;
        
        let neededPosition = 30;
        if (elPrev && elPrev.classList.contains('notification') && elPrev.isConnected) {
            neededPosition = elPrev.getBoundingClientRect().bottom + 30;
        }
        
        if (elRect.top > neededPosition) {
            el.style.top = elRect.top - 2 + 'px';
        }
    }, 1);
    
    function hide() {
        const hideInterval = setInterval(() => {
            if (opacity <= 0) {
                clearInterval(hideInterval);
                el.remove();
            } else {
                el.style.opacity = '0.' + opacity.toString().padStart(2, '0');
                opacity -= 1;
            }
        }, 5);
    }
}

// Opens the per-task statistics report for the given task. Dispatched as a
// document-level event so any view (header timer, general stats, calendar) can
// trigger it without importing the view-switching layer (avoids import cycles).
export function openTaskReport(taskId) {
    document.dispatchEvent(new CustomEvent('open-task-report', { detail: { taskId } }));
}

// Opens the "edit tracked time" screen of a task, and closes it back to the tasks
// page. Both go through document-level events for the same reason as openTaskReport:
// so a view never has to import the view-switching layer. returnToTimerView makes the
// editor go back to the task's full-page timer once it is saved or cancelled.
export function openTimeEditor(taskId, returnToTimerView = false) {
    document.dispatchEvent(new CustomEvent('open-time-editor', { detail: { taskId, returnToTimerView } }));
}

export function closeTimeEditor() {
    document.dispatchEvent(new CustomEvent('close-time-editor'));
}

// Opens the full-page timer of a task, and closes it back to the tasks page. Same
// document-level event approach as the time editor above.
export function openTimerView(taskId) {
    document.dispatchEvent(new CustomEvent('open-timer-view', { detail: { taskId } }));
}

export function closeTimerView() {
    document.dispatchEvent(new CustomEvent('close-timer-view'));
}

// Asks the tasks page to open its edit form for a task. returnToTimerView makes the
// form go back to the task's full-page timer once it is saved or cancelled.
export function openTaskEditor(taskId, returnToTimerView = false) {
    document.dispatchEvent(new CustomEvent('open-task-editor', { detail: { taskId, returnToTimerView } }));
}

// Writes seconds into a clock made of .h / .m / .s spans; a missing clock is skipped.
export function paintClock(el, seconds, sign = '') {
    if (!el) return;
    const parts = secondsToParts(seconds);
    el.querySelector('.h').innerText = sign + parts.h.toString();
    el.querySelector('.m').innerText = parts.m.toString().padStart(2, '0');
    el.querySelector('.s').innerText = parts.s.toString().padStart(2, '0');
}

// Paints every time-derived field a view of a task holds — only the ones present, so
// the same call serves the task card, the full-page timer and the header widget:
// .timer (elapsed since the last reset), .time-aim, .time-left (negative once the goal
// is passed), .time-total (elapsed including resets), .percentage (done),
// .percentage-left and .progress-fill (a bar whose width is the done share).
export function paintTaskClocks(el, timeAim, timeElapsed, timeElapsedTotal = null) {
    paintClock(el.querySelector('.timer'), timeElapsed);
    paintClock(el.querySelector('.time-aim'), timeAim);
    paintClock(
        el.querySelector('.time-left'),
        Math.abs(timeAim - timeElapsed),
        timeElapsed > timeAim ? '-' : ''
    );
    if (timeElapsedTotal !== null) paintClock(el.querySelector('.time-total'), timeElapsedTotal);

    const done = timeAim ? timeElapsed / timeAim * 100 : 0;
    const left = timeAim ? (timeAim - timeElapsed) / timeAim * 100 : 0;

    const percentage = el.querySelector('.percentage');
    if (percentage) percentage.innerText = done.toFixed(2);

    const percentageLeft = el.querySelector('.percentage-left');
    if (percentageLeft) percentageLeft.innerText = left.toFixed(2);

    const progress = el.querySelector('.progress-fill');
    if (progress) progress.style.width = Math.min(100, Math.max(0, done)) + '%';
}

// Whether text on top of the given CSS color should be light rather than dark. The
// color is resolved by the browser (named colors included) and judged by its relative
// luminance; anything that cannot be parsed counts as light, i.e. dark text.
export function needsLightText(color) {
    const probe = document.createElement('span');
    probe.style.color = color;
    probe.style.display = 'none';
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();

    const match = resolved.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!match) return false;

    const [r, g, b] = match.slice(1, 4).map((value) => {
        const c = Number(value) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    // Below this the dark text (#212529) has less contrast than white does.
    return luminance < 0.18;
}

export function notifyInfo(title, message) {
    notify(title, message, 'info');
}

export function notifySuccess(title, message) {
    notify(title, message, 'success');
}

export function notifyWarning(title, message) {
    notify(title, message, 'warning');
}

export function notifyCritical(title, message) {
    notify(title, message, 'critical');
}

// Modal windows currently on screen, the innermost one last: the keyboard shortcuts
// below always act on the topmost window (e.g. the changelog opened over "About BeeTrack").
const openModals = [];

// Elements that consume Enter on their own, so the window must not steal it from them.
const INTERACTIVE_SELECTOR = 'a[href], button, input, select, textarea, [contenteditable="true"]';

// Centralized keyboard control for every modal window: Enter presses the confirming
// button (Yes / OK), Escape the dismissing one (No / Cancel / Close). Windows mark
// those buttons with data-modal-btn="confirm" / "cancel" — nothing else is needed
// for a new window to get this behavior.
document.addEventListener('keydown', (event) => {
    // event.key is 'Enter' for both the main and the numeric-keypad Enter key.
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    if (!openModals.length) return;

    const form = openModals[openModals.length - 1];

    // Enter belongs to whatever interactive element holds the focus (a link, a field,
    // another button); the confirm button only claims it when nothing else would.
    if (event.key === 'Enter' && event.target?.closest?.(INTERACTIVE_SELECTOR)) return;

    const action = event.key === 'Enter' ? 'confirm' : 'cancel';
    // ~= so a single button can serve both roles (data-modal-btn="confirm cancel"),
    // as in windows whose only button is "OK".
    const btn = form.querySelector(`[data-modal-btn~="${action}"]`);
    if (!btn) return;

    event.preventDefault();
    btn.click();
});

// Builds the shell shared by every modal window: a dimming overlay plus the centered
// white form, both inside one detached container. Registers the window for the
// centralized Enter/Escape handling; close() unregisters it and drops it from the DOM.
// baseZIndex — the overlay's layer; the form sits one above it.
function createModal(formClass = '', baseZIndex = 10000) {
    const container = document.createElement('div');

    const overlay = document.createElement('div');
    overlay.style.position = 'fixed';
    overlay.style.top = '0';
    overlay.style.bottom = '0';
    overlay.style.left = '0';
    overlay.style.right = '0';
    overlay.style.backgroundColor = 'black';
    overlay.style.opacity = '0.2';
    overlay.style.zIndex = String(baseZIndex);

    const form = document.createElement('div');
    form.className = ('position-fixed top-50 start-50 translate-middle p-4 ' + formClass).trim();
    form.style.zIndex = String(baseZIndex + 1);
    form.style.backgroundColor = 'var(--app-modal-bg)';
    form.style.border = '1px solid var(--app-modal-border)';
    form.style.borderRadius = '10px';
    form.style.boxShadow = '0 0 30px black';

    container.append(overlay);
    container.append(form);
    openModals.push(form);

    const close = () => {
        const index = openModals.indexOf(form);
        if (index !== -1) openModals.splice(index, 1);
        container.remove();
    };

    // Puts the ready window on screen; called once the caller has filled the form in.
    const show = () => document.body.append(container);

    return { form, close, show };
}

// Version and date come from version-app.json (via version.js) — the single source of truth.
export const APP_AUTHOR = 'Галковський Павло Дмитрович';
export const APP_AUTHOR_EMAIL = 'pavelhalkovsky@gmail.com';
export const APP_GITHUB_URL = 'https://github.com/PavloHalk/ph-bee-track';
export const APP_LICENSE_NAME = 'PolyForm Noncommercial 1.0.0';
export const APP_LICENSE_URL = 'https://polyformproject.org/licenses/noncommercial/1.0.0';

// "About BeeTrack" modal window: logo, author, version with date, a GitHub link
// inviting people to join the development, and a single "OK" button.
export function showAbout() {
    const { form, close, show } = createModal('text-center about-modal');
    form.style.maxWidth = '420px';

    form.innerHTML = `
        <p class="m-0"><img class="about-logo" src="./img/logo.png" alt="BeeTrack logo" /></p>
        <p class="h3 mt-2">${t('about.title')}</p>
        <p class="mb-1"><strong>${t('about.author')}:</strong><br>${APP_AUTHOR}<br>
            <a href="mailto:${APP_AUTHOR_EMAIL}">${APP_AUTHOR_EMAIL}</a></p>
        <p class="mb-1"><strong>${t('about.version')}:</strong> ${APP_VERSION} (${APP_RELEASE_DATE})</p>
        <p class="mb-3"><strong>${t('about.license')}:</strong>
            <a href="${APP_LICENSE_URL}" target="_blank">${APP_LICENSE_NAME}</a></p>
        <p class="mb-2">${t('about.contribute')}</p>
        <p class="mb-3 about-github">
            <a href="${APP_GITHUB_URL}" target="_blank" title="BeeTrack on GitHub">
                <img src="./img/github.png" alt="BeeTrack on GitHub" />
            </a>
        </p>
        <p class="m-0">
            <span class="btn btn-outline-primary btn-changelog me-2">${t('changelog.title')}</span>
            <span class="btn btn-primary btn-ok" data-modal-btn="confirm cancel">${t('common.ok')}</span></p>`;

    form.querySelector('.btn-ok').addEventListener('click', close);
    form.querySelector('.btn-changelog').addEventListener('click', showChangelog);

    show();
}

// "Changelog" modal window: lists every release from version-app.json, newest first.
// Each release shows its version and date, then a list of changes; the body scrolls
// when the content is taller than the window.
export function showChangelog() {
    // Opens on top of "About BeeTrack", hence the higher layer.
    const { form, close, show } = createModal('changelog-modal', 10002);

    const releasesHtml = releaseHistory.map((release) => `
        <div class="changelog-release">
            <p class="changelog-version">${release.version} (${release.date})</p>
            <hr>
            <ol>${(release.changes ?? []).map((change) => `<li>${change}</li>`).join('')}</ol>
        </div>`).join('');

    form.innerHTML = `
        <p class="h3 mb-3 text-center">${t('changelog.title')}</p>
        <div class="changelog-body">${releasesHtml}</div>
        <p class="m-0 text-center">
            <span class="btn btn-primary btn-ok" data-modal-btn="confirm cancel">${t('common.ok')}</span></p>`;

    form.querySelector('.btn-ok').addEventListener('click', close);

    show();
}

export function showConfirm(title, text, okCallback, cancelCallback) {
    if (!okCallback) okCallback = () => {}
    if (!cancelCallback) cancelCallback = () => {}

    const { form, close, show } = createModal();

    form.innerHTML = `<p class="h3">${title}</p><p>${text}</p><p><span class="btn btn-primary btn-confirm me-2" data-modal-btn="confirm">${t('common.yes')}</span><span class="btn btn-outline-primary btn-cancel" data-modal-btn="cancel">${t('common.cancel')}</span></p>`;

    form.querySelector('.btn-confirm').addEventListener('click', okCallback);
    form.querySelector('.btn-confirm').addEventListener('click', close);

    form.querySelector('.btn-cancel').addEventListener('click', cancelCallback);
    form.querySelector('.btn-cancel').addEventListener('click', close);

    show();
}