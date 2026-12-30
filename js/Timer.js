import Task from './models/Task.js';
import Track from './models/Track.js';
import {osNotify, playSound} from './pyapi.js';
import {fromSqlDateTime, notifySuccess, paintTaskClocks, secondsToParts, toSqlDateTime} from "./utils.js";
import { t } from './i18n.js';

// How often the running task and its record are written to the DB.
const SAVE_EVERY_SECONDS = 5;

export default class Timer {
    #task = null;
    #interval = null;
    #alarmInterval = null;
    #lastStartDate = null;
    // Whole seconds of the current session. Both the task's counters and the track's end
    // are derived from it, so they can never drift apart.
    #sessionSeconds = 0;
    #savedSeconds = 0;
    #elapsedOnLastStart = 0;
    #elapsedTotalOnLastStart = 0;
    #taskNotified = false;
    #track = null;
    #trackSaving = null;

    setTask(task) {
        if (!(task instanceof Task)) throw new TypeError('Timer requires an instance of Task.');

        // Switching to another task stops the one currently running; its buttons are
        // synced back to the stopped state across every view before we move on.
        if (this.#interval) this.stop();

        this.#task = task;
        this.#taskNotified = false;
        this.#renderHeader();
    }

    start() {
        if (this.#interval || !this.#task) return;

        this.#lastStartDate = new Date();
        this.#sessionSeconds = 0;
        this.#savedSeconds = 0;
        this.#elapsedOnLastStart = this.#task.timeElapsed;
        this.#elapsedTotalOnLastStart = this.#task.timeElapsedTotal;
        this.#interval = setInterval(this.#tick.bind(this), 1000);

        this.#track = new Track();
        this.#track.userId = this.#task.userId;
        this.#track.taskId = this.#task.id;
        this.#track.startedAt = toSqlDateTime();
        this.#track.stoppedAt = this.#track.startedAt;
        this.#trackSaving = null;

        // Paint the header from the current task and flip every view to the running state.
        this.#renderHeader();

        notifySuccess(
            t('timer.started.title'),
            t('timer.started.message', { name: this.#task.taskName })
        );

        // The track row is inserted right away (not on the first 5-second tick), so an
        // open stats page can show the running task the moment Start is pressed.
        this.#saveTrack().then(() => {
            document.dispatchEvent(new CustomEvent('timer-started'));
        });
    }

    // Returns a promise that settles once the final task/track writes have landed,
    // for callers that must not touch the same rows before that (deleting tasks).
    stop() {
        if (!this.#interval) return Promise.resolve();

        clearInterval(this.#interval);
        this.#interval = null;

        // Captured locally so a concurrent setTask() reassigning #task/#track does
        // not affect the final writes or the refresh dispatched once they land.
        const task = this.#task;

        // Count the time since the last tick too, and show it.
        this.#updateElapsed();
        this.#renderClocks();

        const taskSaved = task.save();
        // Stopped within the first second: nothing was counted, so no empty record is left.
        const trackSaved = this.#sessionSeconds === 0 ? this.#deleteTrack() : this.#saveTrack();

        this.#track = null;

        // Silence any audible alarm and drop its overlay in every view.
        this.dismissAlarm();
        // Sync the buttons back to the stopped state while #task is still set — the
        // task stays in the header so the bee can resume tracking it later.
        this.#syncButtons(false);

        notifySuccess(
            t('timer.stopped.title'),
            t('timer.stopped.message', { name: task.taskName })
        );

        // Once the final writes have committed, let an open stats page refresh so
        // it shows the just-finalized data.
        return Promise.all([taskSaved, trackSaved]).then(() => {
            document.dispatchEvent(new CustomEvent('timer-stopped'));
        });
    }

    // Whether the timer is currently counting (a task is being tracked).
    isRunning() {
        return !!this.#interval;
    }

    // Whether the timer is counting time for exactly this task. Editing a task's
    // tracked time is only allowed while that is not the case.
    isRunningTask(taskId) {
        return !!this.#interval && String(this.#task?.id) === String(taskId);
    }

    // The record being tracked right now, shaped like a DB row and ending at the last
    // counted second; null while nothing is running or, if a task is given, while that
    // task is not. The id is empty until the initial INSERT lands.
    getRunningRecord(taskId = null) {
        if (!this.#interval || !this.#track) return null;
        if (taskId !== null && !this.isRunningTask(taskId)) return null;

        return { id: this.#track.id, started_at: this.#track.startedAt, stopped_at: this.#trackEnd() };
    }

    // Adopt an externally updated copy of the task shown in the header (its tracked
    // time was edited elsewhere). Without this the widget would keep the stale copy
    // and the next start would write its outdated counters back over the edit.
    // A running task is never replaced — it cannot be edited in the first place.
    syncTask(task) {
        if (this.#interval) return;
        if (!this.#task || String(this.#task.id) !== String(task.id)) return;

        this.#task = task;
        this.#taskNotified = false;
        this.#renderHeader();
    }

    // Adopt a changed "notify when the goal is reached" flag of a task. The Timer's own
    // copy is what its periodic saves write back, so it must not keep the old value;
    // switching it off also silences an alarm that is sounding right now.
    setPlaySound(taskId, playSound) {
        if (!this.#task || String(this.#task.id) !== String(taskId)) return;

        this.#task.playSound = playSound ? 1 : 0;
        if (!playSound) this.dismissAlarm();
    }

    // Stop timing and drop the task from the header entirely (logout / bee switch).
    // Returns the promise of stop(), settling once the final writes have landed.
    clear() {
        const saved = this.stop();
        this.#task = null;
        this.#taskNotified = false;

        document.querySelector('header .header-timer')?.classList.add('d-none');
        return saved;
    }

    // Bring a view of a task that has just been built (its card, its full-page timer) to
    // the current state; from then on the Timer finds it by its id and keeps it in step.
    syncView(view) {
        const running = this.isRunningTask(view.dataset.taskId);
        this.#setRunning(view, running);
        view.querySelector('.btn-stop-alarm').classList.toggle('d-none', !(running && this.isAlarmActive()));
    }

    // Remove the task from the header if it is the one shown there (e.g. archived).
    clearForTask(taskId) {
        if (this.#task && String(this.#task.id) === String(taskId)) this.clear();
    }

    // Reflect a reset (elapsed -> 0) in the header if it currently shows that task.
    resetHeaderClock(taskId) {
        if (!this.#task || String(this.#task.id) !== String(taskId)) return;
        this.#task.timeElapsed = 0;
        this.#renderHeader();
    }

    // Whether the "goal exceeded" alarm is sounding right now, so a view opened while
    // it does can show its own overlay too.
    isAlarmActive() {
        return !!this.#alarmInterval;
    }

    // Silence the looping alarm sound and hide its overlay across every view.
    dismissAlarm() {
        if (this.#alarmInterval) {
            clearInterval(this.#alarmInterval);
            this.#alarmInterval = null;
        }
        for (const view of this.#getViews()) {
            view.querySelector('.btn-stop-alarm')?.classList.add('d-none');
        }
    }

    // Bring the session length and the task's counters up to the current moment.
    #updateElapsed() {
        this.#sessionSeconds = Math.floor(((new Date()) - this.#lastStartDate) / 1000);
        this.#task.timeElapsed = this.#elapsedOnLastStart + this.#sessionSeconds;
        this.#task.timeElapsedTotal = this.#elapsedTotalOnLastStart + this.#sessionSeconds;
    }

    // End of the current track: its start plus the counted seconds, not the wall clock,
    // whose separate rounding could make the track a second longer than the counters.
    #trackEnd() {
        const start = fromSqlDateTime(this.#track.startedAt);
        return toSqlDateTime(new Date(start.getTime() + this.#sessionSeconds * 1000));
    }

    #tick() {
        this.#updateElapsed();

        // Counted from the last save rather than on every fifth second exactly: a late
        // tick can skip a second, and the save must not be skipped along with it.
        if (this.#sessionSeconds - this.#savedSeconds >= SAVE_EVERY_SECONDS) {
            this.#savedSeconds = this.#sessionSeconds;
            this.#task.save();
            this.#saveTrack();
        }

        if (this.#task.timeElapsed > this.#task.timeAim && !this.#taskNotified) {
            this.#taskNotified = true;
            osNotify(
                'BeeTrack - ' + this.#task.taskName,
                t('timer.exceeded')
            );

            if (this.#task.playSound) {
                for (const view of this.#getViews()) {
                    view.querySelector('.btn-stop-alarm')?.classList.remove('d-none');
                }
                this.#alarmInterval = setInterval(() => {
                    playSound();
                }, 1600);
            }
        }

        this.#renderClocks();
        // For views with time-derived fields of their own, so they change in step.
        document.dispatchEvent(new CustomEvent('timer-tick'));
    }

    // Persist the current track up to the last counted second.
    // The track is captured locally because stop() clears #track right after calling this.
    #saveTrack() {
        const track = this.#track;
        if (!track) return Promise.resolve();

        const stoppedAt = this.#trackEnd();
        return this.#queueTrackWrite(() => {
            track.stoppedAt = stoppedAt;
            return track.save();
        });
    }

    #deleteTrack() {
        const track = this.#track;
        return this.#queueTrackWrite(() => track.delete());
    }

    // Writes of a track go one after another, so the initial INSERT, which brings the id,
    // always settles before any UPDATE — otherwise a save fired while the insert is still
    // in flight would add a second row. A failed write is reported by its own promise and
    // must not stop the queue: the next one stores everything counted so far anyway.
    #queueTrackWrite(write) {
        this.#trackSaving = Promise.resolve(this.#trackSaving).catch(() => {}).then(write);
        return this.#trackSaving;
    }

    // Build the list of DOM views mirroring the running task: the always-present header
    // widget, the task card on the tasks page (only while that page is mounted) and the
    // task's full-page timer (only while it is open).
    #getViews() {
        const views = [];

        const header = document.querySelector('header .header-timer');
        if (header) views.push(header);

        if (this.#task) {
            const card = document.querySelector('.task[data-task-id="' + this.#task.id + '"]');
            if (card) views.push(card);

            const page = document.querySelector('.timer-view[data-task-id="' + this.#task.id + '"]');
            if (page) views.push(page);
        }

        return views;
    }

    // Toggle the Start/Stop buttons (and the active marker) in every view.
    #syncButtons(running) {
        for (const view of this.#getViews()) this.#setRunning(view, running);
    }

    #setRunning(view, running) {
        view.querySelector('.btn-start')?.classList.toggle('disabled', running);
        view.querySelector('.btn-stop')?.classList.toggle('disabled', !running);
        // The active marker only exists on the task card and the full-page timer.
        if (view.classList.contains('task') || view.classList.contains('timer-view')) {
            view.classList.toggle('active', running);
        }
    }

    // Paint the header widget from the current task (color, name, clock, buttons).
    #renderHeader() {
        const header = document.querySelector('header .header-timer');
        if (!header || !this.#task) return;

        header.classList.remove('d-none');
        header.querySelector('.header-timer-color').style.backgroundColor = this.#task.color;
        const nameEl = header.querySelector('.header-timer-name');
        nameEl.innerText = this.#task.taskName;
        // Carries the active task id so the header name can open its timer page or report.
        nameEl.dataset.taskId = this.#task.id;
        this.#setClock(header.querySelector('.timer'), this.#task.timeElapsed);
        this.#syncButtons(!!this.#interval);
    }

    // Update the elapsed clock and every other time-derived field each view has.
    #renderClocks() {
        for (const view of this.#getViews()) {
            paintTaskClocks(view, this.#task.timeAim, this.#task.timeElapsed, this.#task.timeElapsedTotal);
        }
    }

    #setClock(el, seconds) {
        const parts = secondsToParts(seconds);
        el.querySelector('.h').innerText = parts.h.toString();
        el.querySelector('.m').innerText = parts.m.toString().padStart(2, '0');
        el.querySelector('.s').innerText = parts.s.toString().padStart(2, '0');
    }
}
