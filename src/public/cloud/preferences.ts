import { combineStorage } from '../combine-storage';
import { checkRow, readMeta, writeMeta } from './engine';
import { cloudSettingKeys, mergeSettings, projectSettings, remoteKey, same, type Row, type Settings } from './model';
import type { CloudApi } from './client';

const load = async () => projectSettings(await chrome.storage.local.get(cloudSettingKeys));

export async function preferencesPending() {
    const [base,local]=await Promise.all([readMeta<Row>('preferences'),load()]);
    return !same(base?.payload,local);
}

export async function syncPreferences(api:CloudApi, uid:string) {
    const item_id = await remoteKey('settings','prefs');
    let base = await readMeta<Row>('preferences');
    const validate = (row:Row) => {
        checkRow(row,uid,'settings');
        if (row.item_id!==item_id || !row.payload || Array.isArray(row.payload)) {throw Error('INVALID_DATA');}
        return projectSettings(row.payload as Settings);
    };
    const rows = await api.pull('settings', base?.revision??0);
    if (!Array.isArray(rows) || rows.length>1) {throw Error('INVALID_DATA');}
    let remote:Row|undefined = rows[0];
    for (let attempt=0; attempt<4; attempt++) {
        if (remote) {
            const payload = validate(remote);
            const local = await load();
            const desired = mergeSettings(base?.payload as Settings|undefined,local,payload);
            const clean = projectSettings(await combineStorage(desired));
            const current = await load();
            const diff = Object.fromEntries(Object.entries(clean).filter(([k,v]) =>
                same(current[k],local[k]) && !same(local[k],v)));
            if (Object.keys(diff).length) {await chrome.storage.local.set(diff);}
            base = {...remote,payload};
            await writeMeta('preferences',base);
        }
        const payload = await load();
        if (same(base?.payload,payload)) {return;}
        const result = await api.apply([{kind:'settings',item_id,payload,base:base?.revision??0}]);
        if (!Array.isArray(result) || result.length!==1) {throw Error('INVALID_DATA');}
        remote = result[0];
        if (same(validate(remote),payload)) {
            await writeMeta('preferences',remote);
            return;
        }
    }
    throw Error('CONFLICT');
}
