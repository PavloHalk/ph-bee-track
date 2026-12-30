const pywebviewWaiter = new Promise((resolve, reject) => {
    if (window.pywebview) resolve(true);

    if (navigator.userAgent === 'pywebview-client') {
        window.addEventListener('pywebviewready', () => {
            if (window.pywebview) {
                resolve(true);
            } else {
                reject(new Error('Unexpected error on initializing pywebview.'));
            }
        });
    } else {
        reject(new Error('Unable to initiate pywebview.'));
    }
});

await pywebviewWaiter;

export async function executeSql(sql, params = []) {
    const result = await pywebview.api.execute_sql(sql, params);

    if (result.status && result.status === 'error') {
        console.warn(sql);
        throw new SqliteError(result.message);
    }

    return result;
}

export async function loadHtml(path) {
    const result = await pywebview.api.load_html_content(path);

    if (result.status && result.status === 'error') throw new SqliteError(result.message);
    
    return result.content;
}

export async function saveConfig(config) {
    await pywebview.api.save_config(JSON.stringify(config));
}

export async function loadConfig() {
    const config = await pywebview.api.load_config();

    try {
        return JSON.parse(config);
    } catch {
        // A damaged file (e.g. the power went out while it was being written) costs only
        // the settings; without this the app would never start again.
        console.warn('config.json is damaged, starting with the default settings.');
        return {};
    }
}

export async function loadVersion() {
    const data = await pywebview.api.load_version();

    return JSON.parse(data);
}

export async function osNotify(title, message) {
    await pywebview.api.notify(title, message);
}

export async function playSound() {
    await pywebview.api.play_sound();
}

class SqliteError extends Error {
    name = 'SqliteError';
}