import Tpl from './Tpl.js';
import Track from '../models/Track.js';
import { t } from '../i18n.js';
import { openTaskReport, secondsToClock, secondsWithin, startOfWeek } from '../utils.js';

export default class TplStatWeekCalendar extends Tpl {
    static HOURS = 24;
    static HOUR_H = 48;

    #userId = 0;
    #currentMonday = null;
    #cache = new Map();
    #includeArchived = false;

    static get htmlPath() {
        return 'stat-week-calendar';
    }

    get classAttr() {
        return 'tpl tpl-stat-week-calendar';
    }

    async init(userId, includeArchived = false) {
        this.#userId = userId;
        this.#includeArchived = includeArchived;
        this.#currentMonday = startOfWeek();

        this.getElement().querySelector('.cal-prev').addEventListener('click', () => {
            this.#currentMonday.setDate(this.#currentMonday.getDate() - 7);
            this.#render();
        });
        this.getElement().querySelector('.cal-next').addEventListener('click', () => {
            this.#currentMonday.setDate(this.#currentMonday.getDate() + 7);
            this.#render();
        });
        this.getElement().querySelector('.cal-today').addEventListener('click', () => {
            this.#currentMonday = startOfWeek();
            this.#render();
        });

        this.#render();
    }

    // Toggling archived: the cache becomes invalid, so clear it
    // and redraw the current week with a fresh request.
    async setIncludeArchived(value) {
        this.#includeArchived = value;
        this.#cache.clear();
        await this.#render();
    }

    // Drop the cache so the visible week is re-fetched with fresh data.
    async refresh() {
        this.#cache.clear();
        await this.#render();
    }

    onLanguageChanged() {
        this.#render();
    }

    // The data is loaded before anything is redrawn, so an automatic refresh swaps the
    // week in one go instead of blinking with an empty grid.
    async #render() {
        const weekDates = this.#getWeekDates(this.#currentMonday);
        const records = await this.#loadRecords(weekDates[0]);

        // While waiting for the request, the user could have flipped further.
        if (this.#weekKey(this.#currentMonday) !== this.#weekKey(weekDates[0])) return;

        this.#buildGrid(weekDates);
        this.#renderTotals(records, weekDates);
        this.#renderTasks(records, weekDates);
    }

    // Fetches tracks only for the displayed week. Already-loaded weeks
    // are cached, so returning to a viewed week makes no request.
    async #loadRecords(monday) {
        const key = this.#weekKey(monday);
        if (!this.#cache.has(key)) {
            this.#cache.set(key, await Track.getWeekRecords(this.#userId, monday, this.#includeArchived));
        }
        return this.#cache.get(key);
    }

    #buildGrid(weekDates) {
        const dayNames = t('stats.week.days');
        const monthNames = t('stats.week.months');

        const grid = this.getElement().querySelector('.cal-grid');
        grid.innerHTML = '<div class="corner-cell"></div>';

        const monday = weekDates[0];
        const sunday = weekDates[6];

        const startLabel = `${monday.getDate()} ${monthNames[monday.getMonth()]}`;
        const endLabel = `${sunday.getDate()} ${monthNames[sunday.getMonth()]} ${sunday.getFullYear()}`;
        this.getElement().querySelector('.cal-week-label').textContent = `${startLabel} – ${endLabel}`;

        weekDates.forEach((date, i) => {
            const h = document.createElement('div');
            h.className = 'day-header' + (this.#isToday(date) ? ' today' : '');
            h.innerHTML = `<div class="day-name">${dayNames[i]}</div>`
                + `<div class="day-date">${date.getDate()}</div>`
                + `<div class="day-sub">${this.#pad(date.getDate())}.${this.#pad(date.getMonth() + 1)}</div>`;
            h.appendChild(this.#makeDayTotal(i));
            grid.appendChild(h);
        });

        const timeCol = document.createElement('div');
        timeCol.className = 'time-label-col';
        for (let h = 0; h < TplStatWeekCalendar.HOURS; h++) {
            const lbl = document.createElement('div');
            lbl.className = 'time-label';
            lbl.textContent = `${this.#pad(h)}:00`;
            timeCol.appendChild(lbl);
        }
        grid.appendChild(timeCol);

        weekDates.forEach((date, dayIdx) => {
            const col = document.createElement('div');
            col.className = 'day-col';
            col.style.height = (TplStatWeekCalendar.HOURS * TplStatWeekCalendar.HOUR_H) + 'px';

            const lines = document.createElement('div');
            lines.className = 'hour-lines';
            for (let h = 0; h < TplStatWeekCalendar.HOURS; h++) {
                const hl = document.createElement('div');
                hl.className = 'hour-line';
                lines.appendChild(hl);
            }
            col.appendChild(lines);

            const layer = document.createElement('div');
            layer.className = 'tasks-layer';
            layer.dataset.day = String(dayIdx);
            col.appendChild(layer);

            grid.appendChild(col);
        });

        // The day totals once more, under the columns.
        const footerCorner = document.createElement('div');
        footerCorner.className = 'footer-corner-cell';
        grid.appendChild(footerCorner);
        weekDates.forEach((date, i) => {
            const footer = document.createElement('div');
            footer.className = 'day-footer' + (this.#isToday(date) ? ' today' : '');
            footer.appendChild(this.#makeDayTotal(i));
            grid.appendChild(footer);
        });
    }

    #renderTasks(records, weekDates) {
        const weekStart = weekDates[0].getTime();
        // Next local midnight after Sunday — DST-safe (a week is not always 7×24h).
        const weekEndDate = new Date(weekDates[6]);
        weekEndDate.setDate(weekEndDate.getDate() + 1);
        const weekEnd = weekEndDate.getTime();

        for (const rec of records) {
            const start = this.#parseUtc(rec.started_at);
            const stop = this.#parseUtc(rec.stopped_at);

            const from = Math.max(start, weekStart);
            const to = Math.min(stop, weekEnd);
            if (from > to) continue;

            // A just-started track has stopped_at == started_at. It still has to appear
            // (as a minimum-height block) the moment Start is pressed, so a zero-length
            // track is drawn on the single day that contains that instant.
            const isPoint = from === to;

            for (let i = 0; i < 7; i++) {
                const dayStart = weekDates[i].getTime();
                // Next local midnight — DST-safe (a day is not always 24h).
                const dayEndDate = new Date(weekDates[i]);
                dayEndDate.setDate(dayEndDate.getDate() + 1);
                const dayEnd = dayEndDate.getTime();

                const segFrom = Math.max(from, dayStart);
                const segTo = Math.min(to, dayEnd);
                if (isPoint ? (from < dayStart || from >= dayEnd) : segFrom >= segTo) continue;

                // Rounded before splitting into hours and minutes, or 10:59:40 would
                // turn into 10:60.
                const fromMin = Math.round((segFrom - dayStart) / 60000);
                const toMin = Math.round((segTo - dayStart) / 60000);

                this.#addTask({
                    taskId: rec.task_id,
                    name: rec.task_name || t('stats.week.task'),
                    color: rec.task_color || '#6c757d',
                    dayIndex: i,
                    startHour: Math.floor(fromMin / 60),
                    startMin: fromMin % 60,
                    endHour: Math.floor(toMin / 60),
                    endMin: toMin % 60,
                });
            }
        }
    }

    // An empty total of a day; #renderTotals fills it in once the records are loaded.
    #makeDayTotal(dayIdx) {
        const el = document.createElement('div');
        el.className = 'day-total';
        el.dataset.day = String(dayIdx);
        el.title = t('stats.week.dayTotal');
        // Keeps the height of the line, so the grid does not jump when it is filled.
        el.textContent = '\u00a0';
        return el;
    }

    // Time spent on each day of the shown week (above and under its column) and in the
    // whole week (next to the navigation buttons).
    #renderTotals(records, weekDates) {
        let weekTotal = 0;

        weekDates.forEach((date, i) => {
            // Next local midnight — DST-safe (a day is not always 24h).
            const nextDay = new Date(date);
            nextDay.setDate(nextDay.getDate() + 1);

            const seconds = secondsWithin(records, date, nextDay);
            weekTotal += seconds;

            for (const el of this.getElement().querySelectorAll(`.day-total[data-day="${i}"]`)) {
                el.textContent = secondsToClock(seconds);
                el.classList.toggle('empty', seconds === 0);
            }
        });

        this.getElement().querySelector('.cal-week-total').textContent =
            t('stats.week.weekTotal', { time: secondsToClock(weekTotal) });
    }

    #addTask(task) {
        const layer = this.getElement().querySelector(`.tasks-layer[data-day="${task.dayIndex}"]`);
        if (!layer) return;

        const startPx = (task.startHour + task.startMin / 60) * TplStatWeekCalendar.HOUR_H;
        const endPx = (task.endHour + task.endMin / 60) * TplStatWeekCalendar.HOUR_H;
        const height = Math.max(endPx - startPx, 6);

        const timeStr = `${this.#formatTime(task.startHour, task.startMin)} – ${this.#formatTime(task.endHour, task.endMin)}`;
        const durationMin = (task.endHour * 60 + task.endMin) - (task.startHour * 60 + task.startMin);
        const durationStr = `${t('stats.week.duration')}: ${this.#formatDuration(durationMin)}`;

        const block = document.createElement('div');
        block.className = 'task-block';
        block.style.top = startPx + 'px';
        block.style.height = height + 'px';
        block.style.background = task.color;
        block.style.color = task.textColor || '#fff';
        // Same as on the card (name + time + duration) — so it is visible on short
        // tracks, where the text does not fit inside the block.
        block.title = `${task.name}\n${timeStr}\n${durationStr}`;
        block.innerHTML = '<div class="task-name"></div>'
            + (height > 28 ? `<div class="task-time">${timeStr}</div>` : '')
            + (height > 44 ? `<div class="task-time">${durationStr}</div>` : '');
        // Set as text, not HTML: the name is typed in by the bee.
        block.querySelector('.task-name').textContent = task.name;
        // A click anywhere on the card opens that task's report.
        if (task.taskId != null) {
            block.style.cursor = 'pointer';
            block.addEventListener('click', () => openTaskReport(task.taskId));
        }
        layer.appendChild(block);
    }

    #getWeekDates(monday) {
        return Array.from({ length: 7 }, (_, i) => {
            const d = new Date(monday);
            d.setDate(monday.getDate() + i);
            return d;
        });
    }

    #isToday(d) {
        const n = new Date();
        return d.getDate() === n.getDate()
            && d.getMonth() === n.getMonth()
            && d.getFullYear() === n.getFullYear();
    }

    #weekKey(monday) {
        return `${monday.getFullYear()}-${this.#pad(monday.getMonth() + 1)}-${this.#pad(monday.getDate())}`;
    }

    #parseUtc(str) {
        return new Date(str.replace(' ', 'T') + 'Z').getTime();
    }

    #pad(n) {
        return String(n).padStart(2, '0');
    }

    #formatTime(h, m) {
        // A segment ending exactly at the next midnight yields hour 24,
        // which is not a real clock time — show it as 00:00.
        return `${this.#pad(h % 24)}:${this.#pad(m)}`;
    }

    // Track duration as h:mm (hours unpadded, minutes padded) — no seconds.
    #formatDuration(totalMin) {
        const h = Math.floor(totalMin / 60);
        const m = totalMin % 60;
        return `${h}:${this.#pad(m)}`;
    }
}