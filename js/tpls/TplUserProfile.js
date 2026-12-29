import Tpl from './Tpl.js';
import User from '../models/User.js';
import Task from '../models/Task.js';
import { showSelectUser, showTasks } from '../tplFunctions.js';
import { notifySuccess, notifyInfo, showConfirm, validateRequiredLine, focusFirstInvalid, MAX_NAME_LENGTH } from '../utils.js';
import { t, availableLanguages, getLanguage, setLanguage } from '../i18n.js';
import { getTheme, setTheme } from '../theme.js';

export default class TplUserProfile extends Tpl {
    static get htmlPath() {
        return 'user-profile';
    }

    get classAttr() {
        return 'tpl tpl-user-profile';
    }
    
    init(timer) {
        const profileElement = document.querySelector('header .profile');
        const form = this.getElement().querySelector("form[name='user-profile']");
        
        const btnUpdate = form.querySelector('.btn-update');
        const btnUpdateClose = form.querySelector('.btn-update-close');
        const btnCancel = form.querySelector('.btn-cancel');
        const btnLogout = form.querySelector('.btn-logout');
        
        form.elements['username'].value = profileElement.dataset.username;
        form.elements['reg_date'].value = profileElement.dataset.registrationDate;
        
        // Closing goes through showTasks, which also rebuilds the tasks page if
        // "Delete all tasks" has dropped it meanwhile.
        const close = async () => {
            await showTasks(profileElement.dataset.userId, timer);
        };

        btnCancel.addEventListener('click', close);

        btnLogout.addEventListener('click', async () => {
            this.delete();
            document.querySelector('header .profile').dataset.userId = 0;
            document.querySelector('header .profile').hidden = true;
            document.querySelector('.tpl-tasks')?.remove();
            await showSelectUser();
        });
        
        form.elements['username'].addEventListener('input', (event) => {
            event.target.classList.remove('invalid');
            event.target.nextElementSibling.innerText = '';
        });
        
        btnUpdate.addEventListener('click', async () => {
            await handleUpdate();
        });
        btnUpdateClose.addEventListener('click', async () => {
            if (!await handleUpdate()) return;
            await close();
        });

        this.#initSettings(form);
        this.#initTaskDeletion(form, profileElement, timer);
        
        setTimeout(() => {
            form.elements['username'].focus();
        }, 10);
        
        async function handleUpdate() {
            const username = validateRequiredLine(form.elements['username'], MAX_NAME_LENGTH, {
                empty: t('user.profile.errors.empty'),
                tooLong: t('user.profile.errors.tooLong', { max: MAX_NAME_LENGTH }),
            });
            if (username === null) {
                focusFirstInvalid(form);
                return false;
            }

            const profileElement = document.querySelector('header .profile');
            const user = await User.getById(profileElement.dataset.userId);

            user.username = username;
            try {
                await user.save();
                profileElement.dataset.username = user.username;
                profileElement.querySelector('.username').innerText = user.username;

                notifySuccess(
                    t('user.profile.updated.title'),
                    t('user.profile.updated.message')
                );
                return true;
            } catch {
                form.elements['username'].classList.add('invalid');
                form.elements['username'].nextElementSibling.innerText = t('user.profile.errors.exists');
                focusFirstInvalid(form);
                return false;
            }
        }
    }

    // Language and theme: the same settings as the footer selector and the header
    // toggle. Both stay in sync whichever control changes them.
    #initSettings(form) {
        const langSelect = form.elements['lang'];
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

        const themeSelect = form.elements['theme'];
        themeSelect.value = getTheme();
        themeSelect.addEventListener('change', async () => {
            await setTheme(themeSelect.value);
        });

        // The listeners outlive this view, so they do nothing once it is gone.
        document.addEventListener('language-changed', () => {
            if (this.getElement()?.isConnected) langSelect.value = getLanguage();
        });
        document.addEventListener('theme-changed', () => {
            if (this.getElement()?.isConnected) themeSelect.value = getTheme();
        });
    }

    // "Delete archived tasks" / "Delete all tasks": both ask for confirmation first,
    // spelling out what is lost, and remove the tasks together with their tracks.
    #initTaskDeletion(form, profileElement, timer) {
        form.querySelector('.btn-delete-archived').addEventListener('click', async () => {
            const userId = profileElement.dataset.userId;
            if (!await Task.countForUser(userId, true)) {
                notifyInfo(t('user.profile.settings.nothingTitle'), t('user.profile.settings.nothingArchived'));
                return;
            }

            showConfirm(
                t('user.profile.settings.confirmDeleteArchived.title'),
                t('user.profile.settings.confirmDeleteArchived.text'),
                async () => {
                    const count = await Task.countForUser(userId, true);
                    // Archived tasks are never on the tasks page, so it needs no update.
                    await Task.deleteForUser(userId, true);
                    notifySuccess(
                        t('user.profile.settings.deletedTitle'),
                        t('user.profile.settings.deletedMessage', { count })
                    );
                }
            );
        });

        form.querySelector('.btn-delete-all').addEventListener('click', async () => {
            const userId = profileElement.dataset.userId;
            if (!await Task.countForUser(userId)) {
                notifyInfo(t('user.profile.settings.nothingTitle'), t('user.profile.settings.nothingAll'));
                return;
            }

            showConfirm(
                t('user.profile.settings.confirmDeleteAll.title'),
                t('user.profile.settings.confirmDeleteAll.text'),
                async () => {
                    const count = await Task.countForUser(userId);
                    // Stop the timer and wait for its final writes, so they cannot land
                    // after the delete and bring a track back.
                    await timer.clear();
                    await Task.deleteForUser(userId);
                    // The hidden tasks page still holds the deleted cards; drop it so
                    // the next visit builds it afresh.
                    document.querySelector('.tpl-tasks')?.remove();
                    document.dispatchEvent(new CustomEvent('tasks-deleted'));
                    notifySuccess(
                        t('user.profile.settings.deletedTitle'),
                        t('user.profile.settings.deletedMessage', { count })
                    );
                }
            );
        });
    }
}