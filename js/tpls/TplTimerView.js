import Tpl from './Tpl.js';
import Task from '../models/Task.js';
import { t } from '../i18n.js';
import {
    closeTimerView,
    needsLightText,
    notifyCritical,
    notifySuccess,
    openTaskEditor,
    paintTaskClocks,
    showConfirm,
} from '../utils.js';

// The full-page timer of a single task, opened from the title of its card. It is one
// more view of the shared Timer: the Timer finds it by its data-task-id and keeps its
// clocks, Start/Stop buttons and alarm overlay in step, exactly as it does for the card
// and the header widget. Editing goes through the tasks page's own form, which comes
// back here afterwards; archiving closes the page.
//
// The tiles under the buttons can be selected, and the big digits show the value of
// the selected one — the elapsed time by default. The Timer only paints the tiles; the
// big digits follow them through a MutationObserver, so the Timer needs no knowledge
// of which tile is selected.
export default class TplTimerView extends Tpl {
    #task = null;
    #timer = null;
    #view = null;

    static get htmlPath() {
        return 'timer-view';
    }

    get classAttr() {
        return 'tpl tpl-timer-view';
    }

    async init(taskId, timer) {
        this.#timer = timer;
        this.#view = this.getElement().querySelector('.timer-view');
        this.#task = await Task.getById(taskId);

        // The header widget switches to the task this page is about, even before it is
        // started. Not while another task is being timed: the header always shows the
        // running task, and switching would stop it.
        if (!this.#timer.isRunning()) this.#timer.setTask(this.#task);

        this.#render();
        this.#selectStat('current');

        this.#listenStatSelect();
        this.#observeStats();
        this.#listenBtnStart();
        this.#listenBtnStop();
        this.#listenBtnReset();
        this.#listenBtnClose();
        this.#listenBtnEdit();
        this.#listenBtnArchive();
        this.#listenBtnStopAlarm();
    }

    #isRunning() {
        return this.#timer.isRunningTask(this.#task.id);
    }

    #render() {
        const view = this.#view;
        const task = this.#task;

        view.dataset.taskId = task.id;
        view.style.backgroundColor = task.color;
        view.style.boxShadow = '0 0 50px ' + task.color;
        view.classList.toggle('on-dark', needsLightText(task.color));

        view.querySelector('.timer-view-title').innerText = task.taskName;
        const description = view.querySelector('.timer-view-description');
        description.innerText = task.description ?? '';
        description.classList.toggle('d-none', !task.description);

        paintTaskClocks(view, task.timeAim, task.timeElapsed, task.timeElapsedTotal);

        // From here on the Timer keeps these in step; this only sets the initial state.
        const running = this.#isRunning();
        view.querySelector('.btn-start').classList.toggle('disabled', running);
        view.querySelector('.btn-stop').classList.toggle('disabled', !running);
        view.classList.toggle('active', running);
        view.querySelector('.btn-stop-alarm').classList.toggle('d-none', !(running && this.#timer.isAlarmActive()));
    }

    // Marks one tile as selected and shows its value in the big digits.
    #selectStat(key) {
        for (const tile of this.#view.querySelectorAll('.timer-view-stat')) {
            const selected = tile.dataset.stat === key;
            tile.classList.toggle('selected', selected);
            tile.setAttribute('aria-pressed', String(selected));
        }
        this.#mirrorSelectedStat();
    }

    // Copies the selected tile's value (and its label) into the big digits.
    #mirrorSelectedStat() {
        const tile = this.#view.querySelector('.timer-view-stat.selected');
        if (!tile) return;

        const text = (el) => el.textContent.replace(/\s+/g, ' ').trim();

        const clock = this.#view.querySelector('.timer-view-clock');
        const value = text(tile.querySelector('.timer-view-stat-value'));
        if (clock.textContent !== value) clock.textContent = value;

        const label = this.#view.querySelector('.timer-view-clock-label');
        const caption = text(tile.querySelector('.timer-view-stat-label'));
        if (label.textContent !== caption) label.textContent = caption;
    }

    #listenStatSelect() {
        const stats = this.#view.querySelector('.timer-view-stats');

        stats.addEventListener('click', (event) => {
            const tile = event.target.closest('.timer-view-stat');
            if (tile) this.#selectStat(tile.dataset.stat);
        });

        // The tiles act as buttons, so they also respond to Enter and Space.
        stats.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            const tile = event.target.closest('.timer-view-stat');
            if (!tile) return;

            event.preventDefault();
            this.#selectStat(tile.dataset.stat);
        });
    }

    // Every repaint of the tiles — a timer tick, a reset, a language switch relabeling
    // them — is mirrored into the big digits. Only the tiles are observed, so writing
    // the big digits cannot trigger the observer again.
    #observeStats() {
        const observer = new MutationObserver(() => this.#mirrorSelectedStat());
        observer.observe(this.#view.querySelector('.timer-view-stats'), {
            subtree: true,
            childList: true,
            characterData: true,
        });
    }

    #listenBtnStart() {
        this.#view.querySelector('.btn-start').addEventListener('click', async (event) => {
            if (event.currentTarget.classList.contains('disabled')) return;

            // A fresh copy, as the card does: the saved counters are the ones to resume from.
            const task = await Task.getById(this.#task.id);
            this.#timer.setTask(task);
            this.#timer.start();
        });
    }

    #listenBtnStop() {
        this.#view.querySelector('.btn-stop').addEventListener('click', (event) => {
            if (event.currentTarget.classList.contains('disabled')) return;

            this.#timer.stop();
        });
    }

    #listenBtnReset() {
        this.#view.querySelector('.btn-reset').addEventListener('click', () => {
            showConfirm(t('tasks.confirmReset.title'), t('tasks.confirmReset.text'), async () => {
                // The final counters of a running task are written asynchronously on
                // stop; wait for them, otherwise they could land after the reset.
                if (this.#isRunning()) {
                    const stopped = new Promise((resolve) => {
                        document.addEventListener('timer-stopped', resolve, { once: true });
                    });
                    this.#timer.stop();
                    await stopped;
                }

                const task = await Task.getById(this.#task.id);
                task.timeElapsed = 0;
                await task.save();
                this.#task = task;

                // Keep the header widget and the task card in sync as well.
                this.#timer.resetHeaderClock(task.id);
                document.dispatchEvent(new CustomEvent('task-time-updated', { detail: { taskId: task.id } }));

                paintTaskClocks(this.#view, task.timeAim, task.timeElapsed, task.timeElapsedTotal);
            });
        });
    }

    #listenBtnClose() {
        this.#view.querySelector('.btn-close-view').addEventListener('click', () => {
            closeTimerView();
        });
    }

    #listenBtnEdit() {
        this.#view.querySelector('.btn-edit-task').addEventListener('click', () => {
            if (this.#isRunning()) {
                notifyCritical(
                    t('tasks.notifications.trackingTitle'),
                    t('tasks.notifications.trackingEdit')
                );
                return;
            }

            // Back to the tasks page, whose edit form then returns to this page.
            closeTimerView();
            openTaskEditor(this.#task.id, true);
        });
    }

    #listenBtnArchive() {
        this.#view.querySelector('.btn-archive-task').addEventListener('click', () => {
            if (this.#isRunning()) {
                notifyCritical(
                    t('tasks.notifications.trackingTitle'),
                    t('tasks.notifications.trackingArchive')
                );
                return;
            }

            showConfirm(t('tasks.confirmArchive.title'), t('tasks.confirmArchive.text'), async () => {
                const task = await Task.getById(this.#task.id);
                await task.archive();

                // Drop the task from the header widget and from the tasks page.
                this.#timer.clearForTask(task.id);
                document.dispatchEvent(new CustomEvent('task-archived', { detail: { taskId: task.id } }));

                notifySuccess(
                    t('tasks.notifications.archivedTitle'),
                    t('tasks.notifications.archivedMessage', { name: task.taskName })
                );
                closeTimerView();
            });
        });
    }

    #listenBtnStopAlarm() {
        this.#view.querySelector('.btn-stop-alarm').addEventListener('click', () => {
            this.#timer.dismissAlarm();
        });
    }
}
