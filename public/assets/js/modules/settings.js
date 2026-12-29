// What the player chose, kept in this browser. The How to Play page shows the same keys.

function readSettings() {
    try {
        return JSON.parse(localStorage.getItem('settings'));
    } catch {
        return null;
    }
}

export const settings = { song: 'random', keys: ['a', 's', 'd', 'f', 'g'], buttons: [0, 1, 3, 2, 4], ...readSettings() };

export function storeSettings(changes) {
    Object.assign(settings, changes);
    try {
        localStorage.setItem('settings', JSON.stringify(settings));
    } catch {
        // Private windows can refuse storage. The choices still count until the page closes.
    }
}
