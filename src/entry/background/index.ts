import './context-menus';
import './install';
import './on-message';
import './tabs';
import './commands';
import './web-request';
import './sync';
import './cloud-sync';
import './web-navigation';

// A history page opened during an unpacked upgrade can otherwise keep the previous worker active.
const worker = self as unknown as {
    addEventListener(type: 'install', listener: (event: { waitUntil: (task: Promise<void>) => void }) => void): void;
    skipWaiting(): Promise<void>;
};
worker.addEventListener('install', event => event.waitUntil(worker.skipWaiting()));
