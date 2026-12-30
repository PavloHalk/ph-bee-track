import { loadHtml } from '../pyapi.js';
import { translateDom } from '../i18n.js';

// Every view by its element. The document-level events below are passed only to the views
// that are on the page right now; the map is weak, so a view whose element has been
// removed from the page is garbage-collected with it.
const views = new WeakMap();

function notifyViews(hook) {
    for (const el of document.querySelectorAll('.tpl')) views.get(el)?.[hook]();
}
document.addEventListener('language-changed', () => notifyViews('onLanguageChanged'));
document.addEventListener('theme-changed', () => notifyViews('onThemeChanged'));

export default class Tpl {
    #el = null;

    constructor() {
        if (new.target === Tpl) throw new Error("Creating instances of Tpl class is restricted. Create children instead.");

        this.#el = document.createElement('div');
        this.#el.className = this.classAttr;
        views.set(this.#el, this);
    }

    static async create() {
        const tpl = new this();
        tpl.getElement().innerHTML = await loadHtml(this.htmlPath);
        translateDom(tpl.getElement());
        tpl.init(...arguments);
        return tpl;
    }

    static get htmlPath() {
        return 'base';
    }

    get classAttr() {
        return 'tpl';
    }

    getElement() {
        return this.#el;
    }

    init() {
        throw new Error('You have to implement this method in child class.');
    }

    // Elements with data-i18n are translated by the global translateDom. This hook is
    // for content the template renders itself in JS (month names, legends, etc.).
    onLanguageChanged() {}

    // Colors written into a stylesheet follow the theme on their own. This hook is for
    // the ones a template computes in JS and writes as inline styles.
    onThemeChanged() {}

    show() {
        this.#el.hidden = false;
    }

    hide() {
        this.#el.hidden = true;
    }

    delete() {
        this.#el.remove();
        this.#el = null;
    }
}