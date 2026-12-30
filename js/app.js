import { executeSql, loadConfig } from './pyapi.js';
import { initI18n, setLanguage, getLanguage, availableLanguages, t } from './i18n.js';
import { initTheme, toggleTheme } from './theme.js';
import {showCreateUser, showSelectUser, showUserProfile, showTasks, showStats, showEditTime, showTimerView} from './tplFunctions.js';
import User from './models/User.js';
import Timer from './Timer.js';
import { initHeaderTotals, setHeaderTotalsUser } from './headerTotals.js';
import { showAbout, notifyCritical, openTaskReport, openTimerView } from './utils.js';
import { APP_VERSION } from './version.js';

await initTheme();
await initI18n();

// Safety net: surface otherwise-silent failures from async handlers (e.g. a failed
// DB write that nobody awaited) instead of letting them vanish into the console.
// Errors handled explicitly elsewhere don't reach here, since they aren't re-thrown.
window.addEventListener('unhandledrejection', (event) => {
    console.error(event.reason);
    notifyCritical(t('errors.unexpectedTitle'), t('errors.unexpected'));
});

const config = await loadConfig();
const timer = new Timer();
initHeaderTotals(timer);

const langSelect = document.querySelector('footer .lang-select');
for (const language of availableLanguages) {
    const option = document.createElement('option');
    option.value = language.code;
    option.textContent = language.name;
    langSelect.append(option);
}
langSelect.value = getLanguage();
langSelect.addEventListener('change', async () => {
    await setLanguage(langSelect.value);
});
// The language can also be switched from the profile page; keep this selector in step.
document.addEventListener('language-changed', () => {
    langSelect.value = getLanguage();
});

document.querySelector('footer .app-version').textContent = APP_VERSION;

const profileElement = document.querySelector('header .profile');

// The name placeholder cannot be translated via data-i18n,
// because after login this element holds the user's real name.
function translateProfilePlaceholder() {
    if (!Number(profileElement.dataset.userId)) {
        profileElement.querySelector('.username').innerText = t('header.noProfile');
    }
}
translateProfilePlaceholder();
document.addEventListener('language-changed', translateProfilePlaceholder);

const profileObserver = new MutationObserver(async (mutations) => {
    // Logging out or switching to another bee resets the header timer entirely —
    // the running task belongs to the previous session and must not linger.
    timer.clear();
    setHeaderTotalsUser(mutations[0].target.dataset.userId);

    if (Number(mutations[0].target.dataset.userId) === 0) {
        document.querySelector('header .btn-stat').classList.add('d-none');
        document.querySelector('header .btn-tasks').classList.add('d-none');
        return;
    }

    await showTasks(mutations[0].target.dataset.userId, timer);
});
profileObserver.observe(profileElement, { attributes: true, attributeFilter: ['data-user-id'] });

const checkUsers = await executeSql("SELECT COUNT(*) AS users_count FROM users");
if (!checkUsers[0].users_count) {
    await showCreateUser(false);
} else {
    // The bee may be missing from the database, e.g. if the file was replaced.
    const user = config.last_logged_user_id
        ? await User.getById(config.last_logged_user_id).catch(() => null)
        : null;

    if (!user) {
        await showSelectUser();
    } else {
        const profile = document.querySelector('header .profile');
        
        profile.querySelector('.username').innerText = user.username;
        profile.dataset.userId = user.id;
        profile.dataset.username = user.username;
        profile.dataset.registrationDate = user.created_at;
        profile.hidden = false;
    }
}

document.querySelector('header .profile').addEventListener('click', async () => {
    await showUserProfile(timer);
});

document.querySelector('header .btn-stat').addEventListener('click', async () => {
    await showStats(document.querySelector('header .profile').dataset.userId, null, timer);
});
document.querySelector('header .btn-tasks').addEventListener('click', async () => {
    await showTasks(document.querySelector('header .profile').dataset.userId, timer);
});

// Opening a per-task report from any screen (header timer, general stats table /
// chart legends, the calendar card) goes through this single document-level event.
document.addEventListener('open-task-report', async (event) => {
    const userId = document.querySelector('header .profile').dataset.userId;
    if (!Number(userId)) return;
    await showStats(userId, Number(event.detail.taskId), timer);
});
// The tracked-time editor is opened from a task card or from the full-page timer and
// goes back to the screen it was opened from: to the tasks page by the event below, to
// the timer by 'open-timer-view'. Document-level events keep all of these views unaware
// of the view-switching layer.
document.addEventListener('open-time-editor', async (event) => {
    const userId = document.querySelector('header .profile').dataset.userId;
    if (!Number(userId)) return;
    await showEditTime(Number(event.detail.taskId), timer, !!event.detail.returnToTimerView);
});
document.addEventListener('close-time-editor', async () => {
    const userId = document.querySelector('header .profile').dataset.userId;
    if (!Number(userId)) return;
    await showTasks(userId, timer);
});
// The full-page timer is opened from the title of a task card and closed back to the
// tasks page — again through document-level events. The header buttons need nothing
// extra: every other screen drops it like any other non-tasks view.
document.addEventListener('open-timer-view', async (event) => {
    const userId = document.querySelector('header .profile').dataset.userId;
    if (!Number(userId)) return;
    await showTimerView(Number(event.detail.taskId), timer);
});
document.addEventListener('close-timer-view', async () => {
    const userId = document.querySelector('header .profile').dataset.userId;
    if (!Number(userId)) return;
    await showTasks(userId, timer);
});
document.querySelector('header .btn-about').addEventListener('click', () => {
    showAbout();
});
document.querySelector('header .btn-theme').addEventListener('click', async () => {
    await toggleTheme();
});

// Header timer widget — mirrors the running task and stays usable from any screen.
// Start/Stop drive the same Timer as the tasks page, so both views stay in sync.
const headerTimer = document.querySelector('header .header-timer');
headerTimer.querySelector('.btn-start').addEventListener('click', () => {
    if (headerTimer.querySelector('.btn-start').classList.contains('disabled')) return;
    timer.start();
});
headerTimer.querySelector('.btn-stop').addEventListener('click', () => {
    if (headerTimer.querySelector('.btn-stop').classList.contains('disabled')) return;
    timer.stop();
});
headerTimer.querySelector('.btn-stop-alarm').addEventListener('click', () => {
    timer.dismissAlarm();
});
// Clicking the task's name in the header opens its full-page timer, or, when that very
// page is already open, the task's statistics report.
headerTimer.querySelector('.header-timer-name').addEventListener('click', () => {
    const taskId = headerTimer.querySelector('.header-timer-name').dataset.taskId;
    if (!taskId) return;

    if (document.querySelector('.tpl-timer-view .timer-view')?.dataset.taskId === taskId) {
        openTaskReport(taskId);
    } else {
        openTimerView(taskId);
    }
});