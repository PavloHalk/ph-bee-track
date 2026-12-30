import Tpl from './Tpl.js';
import Track from '../models/Track.js';
import { t } from '../i18n.js';
import { secondsToClock, secondsPerDayOfYear } from '../utils.js';
import { isDarkTheme } from '../theme.js';

export default class TplStatHeatMap extends Tpl {
    static STEP = 17;
    #year = new Date().getFullYear();
    #userId = 0;
    #includeArchived = false;
    #onYearChanged = null;

    get year() {
        return this.#year;
    }

    // Callback invoked after year navigation (a sibling report
    // hooks in through it to update together with the map).
    setOnYearChanged(callback) {
        this.#onYearChanged = callback;
    }
    
    static get htmlPath() {
        return 'stat-heat-map';
    }
    
    get classAttr() {
        return 'tpl tpl-stat-heat-map';
    }
    
    async init(userId, includeArchived = false) {
        this.#userId = userId;
        this.#includeArchived = includeArchived;

        this.#find('#bp').addEventListener('click', () => this.#changeYear(-1));
        this.#find('#bn').addEventListener('click', () => this.#changeYear(1));

        await this.#render();
    }

    // Looked up inside the view, not in the document: the page can be closed while its
    // data is still loading.
    #find(selector) {
        return this.getElement().querySelector(selector);
    }

    async #changeYear(step) {
        this.#year += step;
        await this.#render();
        this.#onYearChanged?.(this.#year);
    }

    async setIncludeArchived(value) {
        this.#includeArchived = value;
        await this.#render();
    }

    // Re-query and re-render the current year (fresh data).
    async refresh() {
        await this.#render();
    }

    onLanguageChanged() {
        this.#render();
    }

    // The cell colors are computed per day and written as inline styles, so the map
    // has to be repainted when the theme flips.
    onThemeChanged() {
        this.#render();
    }

    // The data is loaded before anything is redrawn, so an automatic refresh swaps the
    // map in one go instead of blinking with an empty one.
    async #render() {
        const year = this.#year;
        const includeArchived = this.#includeArchived;
        const records = await Track.getYearRecords(this.#userId, year, includeArchived);

        // While the request was running, the user could have flipped the year or toggled
        // the filter — in that case this result is already stale.
        if (year !== this.#year || includeArchived !== this.#includeArchived) return;

        const secondsPerDay = secondsPerDayOfYear(records, year);
        const max = Math.max(...Object.values(secondsPerDay));
        const months = t('stats.heatmap.months');

        const labels = [];
        const columns = [];
        let lastMonth = -1;

        this.#buildCal().forEach((week, weekIndex) => {
            const newMonthDay = week.find((d) => d.getFullYear() === year && d.getMonth() !== lastMonth);
            if (newMonthDay) {
                lastMonth = newMonthDay.getMonth();
                const label = document.createElement('div');
                label.className = 'mlabel';
                label.style.left = (weekIndex * TplStatHeatMap.STEP) + 'px';
                label.textContent = months[lastMonth];
                labels.push(label);
            }

            const column = document.createElement('div');
            column.className = 'wcol';
            column.append(...week.map((d) => this.#makeDay(d, secondsPerDay, max)));
            columns.push(column);
        });

        this.#find('#yd').textContent = String(year);
        this.#find('#ml').replaceChildren(...labels);
        this.#find('#wr').replaceChildren(...columns);
    }

    // One cell of the map; days of the neighbouring years only keep the grid even.
    #makeDay(d, secondsPerDay, max) {
        const cell = document.createElement('div');
        if (d.getFullYear() !== this.#year) {
            cell.className = 'day empty';
            return cell;
        }

        const pad = (n) => String(n).padStart(2, '0');
        const seconds = secondsPerDay[`${this.#year}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`];
        const dayName = t('stats.heatmap.days')[(d.getDay() + 6) % 7];
        const monthName = t('stats.heatmap.months')[d.getMonth()];

        cell.className = 'day';
        cell.title = `${dayName}, ${d.getDate()} ${monthName} ${this.#year} - ${secondsToClock(seconds)}`;
        if (seconds > 0) cell.style.backgroundColor = this.#getHeatColor(seconds, max);
        return cell;
    }

    #buildCal() {
        const jan1 = new Date(this.#year, 0, 1);
        const dow = jan1.getDay();
        const startOff = dow === 0 ? 6 : dow - 1;
        const start = new Date(jan1);
        start.setDate(start.getDate() - startOff);

        const dec31 = new Date(this.#year, 11, 31);
        const edow = dec31.getDay();
        const endOff = edow === 0 ? 6 : edow - 1;
        const end = new Date(dec31);
        end.setDate(end.getDate() + (6 - endOff));

        const weeks = [];
        const d = new Date(start);
        while (d.getTime() <= end.getTime()) {
            const w = [];
            for (let i = 0; i < 7; i++) { w.push(new Date(d)); d.setDate(d.getDate() + 1); }
            weeks.push(w);
        }
        return weeks;
    }

    #getHeatColor(seconds, max) {
        if (!seconds || seconds <= 0) return null;

        // A power scale (gamma > 0.5) keeps short time light,
        // unlike a logarithmic one, which inflated small values.
        const ratio = max > 0 ? Math.min(seconds / max, 1) : 0;
        const t = Math.pow(ratio, 0.65); // 0..1

        // The scale always runs from "barely above the empty cell" to "loudest": pale
        // blue darkening on the light theme, dark blue brightening on the dark one.
        const [from, to] = isDarkTheme()
            ? [[38, 52, 74], [110, 168, 254]]
            : [[232, 245, 255], [8, 27, 92]];

        const channel = (i) => Math.round(from[i] - t * (from[i] - to[i]));
        return `rgb(${channel(0)},${channel(1)},${channel(2)})`;
    }

}