import { portableSettings } from '../../public/portable-settings';
import { combineStorage } from '../../public/combine-storage';

const prefix = 'xbSettings:';
const stamp = 'xbSettingsVersion';

export async function syncSettingsToOtherBrowsers() {
    const settings = portableSettings(await chrome.storage.local.get(null));
    const revision = crypto.randomUUID();
    const values: Record<string, unknown> = { [stamp]: revision };
    for (const [key, value] of Object.entries(settings)) {
        const name = prefix + key;
        if (new TextEncoder().encode(name + JSON.stringify(value)).length > chrome.storage.sync.QUOTA_BYTES_PER_ITEM) {
            throw Error('SYNC_SIZE');
        }
        values[name] = value;
    }
    await chrome.storage.local.set({ xbSentVersion: revision });
    await chrome.storage.sync.set(values);
    // Replace the legacy monolithic export only after the new transfer succeeds.
    await chrome.storage.sync.remove(['settings', 'settingsSyncId']);
}

async function receive(changes: Record<string, chrome.storage.StorageChange>) {
    const stampChange = changes[stamp]?.newValue;
    let incoming: Record<string, unknown>;
    if (stampChange) {
        const sent = (await chrome.storage.local.get('xbSentVersion')).xbSentVersion;
        if (sent === stampChange) { return; }
        const all = await chrome.storage.sync.get(null);
        incoming = Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith(prefix)).map(([key,val])=>[key.slice(prefix.length),val]));
    } else if (changes.settings?.newValue) { incoming = changes.settings.newValue as Record<string, unknown>; }
    else { return; }
    await chrome.storage.local.set(await combineStorage(portableSettings(incoming)));
}

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') { void receive(changes).catch(() => console.warn('Settings transfer failed')); }
});
