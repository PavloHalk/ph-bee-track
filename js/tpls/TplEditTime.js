import Tpl from './Tpl.js';
import Task from '../models/Task.js';
import Track from '../models/Track.js';
import { t, translateDom } from '../i18n.js';
import {
    closeTimeEditor,
    fromDateTimeInput,
    fromSqlDateTime,
    mergeTimeIntervals,
    notifyCritical,
    notifySuccess,
    notifyWarning,
    openTimerView,
    secondsToClock,
    toDateTimeInput,
    toSqlDateTime,
} from '../utils.js';

// Editing the tracked time of a single task: every row of the table is one time record
// from the DB, and rows can be corrected, added or removed. On save the records are
// merged so that none of them overlap, and the task's own counters (which store the
// seconds separately from the records) are shifted by exactly the same difference the
// records changed by. A task whose timer is running cannot be edited.
export default class TplEditTime extends Tpl {
    #task = null;
    #timer = null;
    // Non-empty records as they are stored right now, oldest first, and their total duration —
    // the baseline every change on this screen is measured against.
    #records = [];
    #originalSeconds = 0;
    #saving = false;
    // Opened from the task's full-page timer rather than from its card.
    #returnToTimerView = false;

    static get htmlPath() {
        return 'edit-time';
    }

    get classAttr() {
        return 'tpl tpl-edit-time';
    }

    async init(taskId, timer, returnToTimerView = false) {
        this.#timer = timer;
        this.#returnToTimerView = returnToTimerView;
        this.#task = await Task.getById(taskId);
        // A record can be left with no length if the app was closed right after Start. It
        // holds no time and would only fail the validation, so it is not shown; saving
        // then removes it from the DB, as any record missing from the table.
        this.#records = (await Track.getRecordsForTask(this.#task.id))
            .filter((record) => record.started_at !== record.stopped_at);
        this.#originalSeconds = this.#records.reduce(
            (acc, record) => acc + this.#duration(fromSqlDateTime(record.started_at), fromSqlDateTime(record.stopped_at)),
            0
        );

        this.#renderSubtitle();
        this.#renderRows();
        this.#updateTotals();

        this.#listenRecordInput();
        this.#listenBtnDeleteRecord();
        this.#listenBtnAddRecord();
        this.#listenBtnSave();
        this.#listenBtnCancel();
        this.#listenTimerStarted();
    }

    onLanguageChanged() {
        translateDom(this.getElement());
        if (!this.#task) return;

        this.#renderSubtitle();
        // Validation messages are rebuilt (in the new language) on the next save attempt.
        this.#clearErrors();
        this.#updateTotals();
    }

    #tbody() {
        return this.getElement().querySelector('.time-edit-table tbody');
    }

    #rows() {
        return [...this.getElement().querySelectorAll('.time-edit-table tbody .record-row')];
    }

    // Whole seconds between two dates, or 0 for anything that is not a real interval.
    #duration(start, stop) {
        if (!start || !stop || stop <= start) return 0;
        return Math.round((stop - start) / 1000);
    }

    #renderSubtitle() {
        this.getElement().querySelector('.time-edit-subtitle').innerText =
            t('timeEdit.subtitle', { name: this.#task.taskName });
    }

    #renderRows() {
        for (const row of this.#rows()) row.remove();

        // Newest first: the record a bee wants to fix is almost always a recent one.
        for (const record of [...this.#records].reverse()) {
            this.#addRow(fromSqlDateTime(record.started_at), fromSqlDateTime(record.stopped_at));
        }

        this.#refreshRows();
    }

    // Clones the hidden template row and fills it in. New rows go on top, next to the
    // most recent records; loaded ones are added in the order they are rendered. The
    // template itself always stays behind the real rows, so it does not shift the
    // zebra striping (which counts every tr, hidden ones included).
    #addRow(start, stop, atTop = false) {
        const tbody = this.#tbody();
        const template = tbody.querySelector('.record-template');

        const row = template.cloneNode(true);
        row.classList.remove('record-template', 'd-none');
        row.classList.add('record-row');

        row.querySelector('.record-start').value = start ? toDateTimeInput(start) : '';
        row.querySelector('.record-stop').value = stop ? toDateTimeInput(stop) : '';

        if (atTop) {
            tbody.prepend(row);
        } else {
            tbody.insertBefore(row, template);
        }

        return row;
    }

    // Renumbers the rows and repaints their durations — everything that depends on the
    // rows themselves rather than on the totals.
    #refreshRows() {
        const rows = this.#rows();

        rows.forEach((row, index) => {
            row.querySelector('.record-number').innerText = String(index + 1);

            const seconds = this.#duration(
                fromDateTimeInput(row.querySelector('.record-start').value),
                fromDateTimeInput(row.querySelector('.record-stop').value)
            );
            row.querySelector('.record-duration').innerText = seconds ? secondsToClock(seconds) : '—';
        });

        this.getElement().querySelector('.records-empty').classList.toggle('d-none', rows.length > 0);
    }

    // Every row that currently holds a real interval, ignoring the ones still being
    // typed in — enough for the live preview under the table.
    #readableIntervals() {
        const intervals = [];

        for (const row of this.#rows()) {
            const start = fromDateTimeInput(row.querySelector('.record-start').value);
            const stop = fromDateTimeInput(row.querySelector('.record-stop').value);
            if (this.#duration(start, stop)) intervals.push({ start, stop });
        }

        return intervals;
    }

    #totalSeconds(intervals) {
        return intervals.reduce((acc, interval) => acc + this.#duration(interval.start, interval.stop), 0);
    }

    // The task counters as they would be after saving: both are moved by the same
    // difference the records changed by (never below zero).
    #countersAfter(seconds) {
        const diff = seconds - this.#originalSeconds;

        return {
            elapsed: Math.max(0, this.#task.timeElapsed + diff),
            elapsedTotal: Math.max(0, this.#task.timeElapsedTotal + diff),
        };
    }

    // Live preview under the table: the resulting times and a note about records that
    // are about to be merged.
    #updateTotals() {
        const { merged, mergedCount } = mergeTimeIntervals(this.#readableIntervals());
        const seconds = this.#totalSeconds(merged);
        const { elapsed, elapsedTotal } = this.#countersAfter(seconds);

        this.#renderTotal('.total-records', seconds, this.#originalSeconds);
        this.#renderTotal('.total-elapsed', elapsed, this.#task.timeElapsed);
        this.#renderTotal('.total-elapsed-total', elapsedTotal, this.#task.timeElapsedTotal);

        const notice = this.getElement().querySelector('.time-edit-overlap');
        notice.innerText = mergedCount ? t('timeEdit.overlapNotice', { count: mergedCount }) : '';
        notice.classList.toggle('d-none', !mergedCount);
    }

    #renderTotal(selector, value, previous) {
        const line = this.getElement().querySelector(selector);
        line.querySelector('.total-value').innerText = secondsToClock(value);
        line.querySelector('.total-was').innerText = value === previous
            ? ''
            : t('timeEdit.totals.was', { value: secondsToClock(previous) });
    }

    #clearErrors() {
        for (const input of this.getElement().querySelectorAll('.record-input')) {
            input.classList.remove('invalid');
        }
        for (const message of this.getElement().querySelectorAll('.field-error-msg')) {
            message.innerText = '';
        }
    }

    // Checks every row and returns the intervals to save, or null if anything is wrong
    // (the offending fields are highlighted and get a message underneath).
    #validate() {
        const now = new Date();
        const intervals = [];
        let valid = true;

        for (const row of this.#rows()) {
            const startInput = row.querySelector('.record-start');
            const stopInput = row.querySelector('.record-stop');
            const startError = row.querySelector('.record-start-error');
            const stopError = row.querySelector('.record-stop-error');

            const start = fromDateTimeInput(startInput.value);
            const stop = fromDateTimeInput(stopInput.value);

            if (!start) {
                startInput.classList.add('invalid');
                startError.innerText = t(startInput.value.trim()
                    ? 'timeEdit.errors.startInvalid'
                    : 'timeEdit.errors.startEmpty');
                valid = false;
            }
            if (!stop) {
                stopInput.classList.add('invalid');
                stopError.innerText = t(stopInput.value.trim()
                    ? 'timeEdit.errors.stopInvalid'
                    : 'timeEdit.errors.stopEmpty');
                valid = false;
            }
            if (!start || !stop) continue;

            if (stop <= start) {
                startInput.classList.add('invalid');
                stopInput.classList.add('invalid');
                stopError.innerText = t('timeEdit.errors.order');
                valid = false;
                continue;
            }
            // stop is the later of the two, so checking it covers the start as well.
            if (stop > now) {
                stopInput.classList.add('invalid');
                stopError.innerText = t('timeEdit.errors.future');
                valid = false;
                continue;
            }

            intervals.push({ start, stop });
        }

        return valid ? intervals : null;
    }

    #listenRecordInput() {
        this.#tbody().addEventListener('input', (event) => {
            if (!event.target.closest('.record-input')) return;

            // Errors can span both fields of a row (and the merge affects other rows),
            // so a single edit invalidates the whole picture — it is rebuilt on save.
            this.#clearErrors();
            this.#refreshRows();
            this.#updateTotals();
        });
    }

    #listenBtnAddRecord() {
        this.getElement().querySelector('.btn-add-record').addEventListener('click', () => {
            // Pre-filled with the last whole hour, so a fresh row is already a valid
            // record and only needs correcting instead of typing from scratch.
            const stop = new Date();
            stop.setSeconds(0, 0);
            const start = new Date(stop);
            start.setHours(start.getHours() - 1);

            const row = this.#addRow(start, stop, true);

            this.#clearErrors();
            this.#refreshRows();
            this.#updateTotals();

            row.querySelector('.record-start').focus();
        });
    }

    #listenBtnDeleteRecord() {
        this.#tbody().addEventListener('click', (event) => {
            if (!event.target.closest('.btn-delete-record')) return;

            event.target.closest('.record-row').remove();

            this.#clearErrors();
            this.#refreshRows();
            this.#updateTotals();
        });
    }

    // Goes back to the screen the editor was opened from.
    #close() {
        if (this.#returnToTimerView) {
            openTimerView(this.#task.id);
        } else {
            closeTimeEditor();
        }
    }

    #listenBtnSave() {
        this.getElement().querySelector('.btn-save-time').addEventListener('click', async () => {
            await this.#save();
        });

        // The screen is a form only for the shared field styling; there is nothing to
        // submit, and Enter inside a field must not reload the app.
        this.getElement().querySelector('form').addEventListener('submit', (event) => {
            event.preventDefault();
        });
    }

    #listenBtnCancel() {
        this.getElement().querySelector('.btn-cancel-time').addEventListener('click', () => {
            this.#close();
        });
    }

    // The timer can be started from the header while this screen is open. A running
    // task must not be edited, so the editor closes and the changes are dropped.
    #listenTimerStarted() {
        const onTimerStarted = () => {
            if (!this.getElement()?.isConnected) {
                document.removeEventListener('timer-started', onTimerStarted);
                return;
            }
            if (!this.#timer?.isRunningTask(this.#task.id)) return;

            notifyCritical(t('tasks.notifications.trackingTitle'), t('timeEdit.notifications.running'));
            this.#close();
        };
        document.addEventListener('timer-started', onTimerStarted);
    }

    async #save() {
        if (this.#saving) return;

        this.#clearErrors();

        if (this.#timer?.isRunningTask(this.#task.id)) {
            notifyCritical(t('tasks.notifications.trackingTitle'), t('timeEdit.notifications.running'));
            return;
        }

        const intervals = this.#validate();
        if (intervals === null) {
            this.getElement().querySelector('.time-edit-error').innerText = t('timeEdit.errors.hasErrors');
            this.getElement().querySelector('.invalid')?.focus();
            return;
        }

        const { merged, mergedCount } = mergeTimeIntervals(intervals);
        const { elapsed, elapsedTotal } = this.#countersAfter(this.#totalSeconds(merged));

        this.#saving = true;
        try {
            await Track.replaceForTask(this.#task.userId, this.#task.id, merged.map((interval) => ({
                startedAt: toSqlDateTime(interval.start),
                stoppedAt: toSqlDateTime(interval.stop),
            })));

            this.#task.timeElapsed = elapsed;
            this.#task.timeElapsedTotal = elapsedTotal;
            await this.#task.save();
        } finally {
            this.#saving = false;
        }

        // The header widget may still hold the pre-edit copy of this task, which would
        // overwrite the fresh counters the next time it is started.
        this.#timer?.syncTask(this.#task);
        // Lets the (currently hidden) tasks page repaint the clocks of this card.
        document.dispatchEvent(new CustomEvent('task-time-updated', { detail: { taskId: this.#task.id } }));

        notifySuccess(
            t('timeEdit.notifications.savedTitle'),
            t('timeEdit.notifications.saved', { name: this.#task.taskName })
        );
        if (mergedCount) {
            notifyWarning(
                t('timeEdit.notifications.mergedTitle'),
                t('timeEdit.notifications.merged', { count: mergedCount })
            );
        }

        this.#close();
    }
}
