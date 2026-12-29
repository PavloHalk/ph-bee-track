import TplNewUser from './tpls/TplNewUser.js';
import TplSelectUser from './tpls/TplSelectUser.js';
import TplUserProfile from './tpls/TplUserProfile.js';
import TplStatContainer from "./tpls/TplStatContainer.js";
import TplTasks from './tpls/TplTasks.js';
import TplEditTime from './tpls/TplEditTime.js';
import TplTimerView from './tpls/TplTimerView.js';

const app = document.getElementById('app');

export async function showCreateUser(showCancelButton = true) {
    const tpl = await TplNewUser.create(showCancelButton);
    app.append(tpl.getElement());
}

export async function showSelectUser() {
    app.innerHTML = '';
    const tpl = await TplSelectUser.create();
    app.append(tpl.getElement());
}

export async function showUserProfile(timer) {
    const tpls = document.querySelectorAll('.tpl');

    for (const tpl of tpls) {
        if (tpl.classList.contains('tpl-tasks')) {
            tpl.classList.add('d-none');
        } else {
            tpl.remove();
        }
    }

    const tpl = await TplUserProfile.create(timer);
    app.append(tpl.getElement());

    document.querySelector('header .btn-stat').classList.remove('d-none');
    document.querySelector('header .btn-tasks').classList.remove('d-none');
}

export async function showTasks(userId, timer) {
    const tpls = document.querySelectorAll('.tpl');
    
    for (const tpl of tpls) {
        if (tpl.classList.contains('tpl-tasks')) {
            tpl.classList.remove('d-none');
        } else {
            tpl.remove();
        }
    }
    
    if (!document.querySelector('.tpl-tasks')) {
        const tpl = await TplTasks.create(userId, timer);
        app.append(tpl.getElement());
    }

    document.querySelector('header .btn-stat').classList.remove('d-none');
    document.querySelector('header .btn-tasks').classList.add('d-none');
}

// The tracked-time editor of one task. Like the statistics screen it only hides the
// tasks page instead of dropping it, so coming back keeps the timer state on the cards.
// returnToTimerView: opened from the task's full-page timer, so it closes back to it.
export async function showEditTime(taskId, timer, returnToTimerView = false) {
    const tpls = document.querySelectorAll('.tpl');

    for (const tpl of tpls) {
        if (tpl.classList.contains('tpl-tasks')) {
            tpl.classList.add('d-none');
        } else {
            tpl.remove();
        }
    }

    const tpl = await TplEditTime.create(taskId, timer, returnToTimerView);
    app.append(tpl.getElement());

    document.querySelector('header .btn-stat').classList.remove('d-none');
    document.querySelector('header .btn-tasks').classList.remove('d-none');
}

// The full-page timer of one task. It only hides the tasks page, so the cards keep
// their timer state and the edit form there stays reachable from this page.
export async function showTimerView(taskId, timer) {
    const tpls = document.querySelectorAll('.tpl');

    for (const tpl of tpls) {
        if (tpl.classList.contains('tpl-tasks')) {
            tpl.classList.add('d-none');
        } else {
            tpl.remove();
        }
    }

    const tpl = await TplTimerView.create(taskId, timer);
    app.append(tpl.getElement());

    document.querySelector('header .btn-stat').classList.remove('d-none');
    document.querySelector('header .btn-tasks').classList.remove('d-none');
}

export async function showStats(userId, taskId = null, timer = null) {
    const tpls = document.querySelectorAll('.tpl');

    for (const tpl of tpls) {
        if (tpl.classList.contains('tpl-tasks')) {
            tpl.classList.add('d-none');
        } else {
            tpl.remove();
        }
    }

    const tpl = await TplStatContainer.create(userId, taskId, timer);
    app.append(tpl.getElement());

    document.querySelector('header .btn-stat').classList.add('d-none');
    document.querySelector('header .btn-tasks').classList.remove('d-none');
}