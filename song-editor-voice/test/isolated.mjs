// Every module comes from the two read-only snapshots below. No HTTP server,
// browser extension, persistent user data directory, download or real-time audio.
import { homedir } from 'node:os';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const cache = homedir() + '/Library/Caches/ms-playwright';
const root = fileURLToPath(new URL('../', import.meta.url));
// Use only an existing automation driver matching the cached browser revisions.
function installedDriver(chrome) {
  const revisions = chrome ? ['1254'] : ['1495', '2215'];
  for (const link of readdirSync(cache + '/.links')) {
    const base = readFileSync(cache + '/.links/' + link, 'utf8').trim();
    if (!base.endsWith('/playwright-core') || !existsSync(base + '/browsers.json')) continue;
    const { browsers } = JSON.parse(readFileSync(base + '/browsers.json', 'utf8'));
    if (revisions.every((id) => browsers.some((b) => b.revision === id))) return base + '/index.mjs';
  }
  throw Error('Point PLAYWRIGHT_PATH at an existing compatible Playwright index.mjs.');
}
export async function isolated(name, run) {
  const chrome = name === 'chromium';
  const pw = await import(
    process.env.PLAYWRIGHT_PATH ||
      (chrome
        ? homedir() + '/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'
        : installedDriver(false))
  );
  const options = {
    chromium: {
      channel: 'chromium',
      args: [
        '--mute-audio',
        '--disable-background-networking',
        '--disable-component-update',
        '--host-resolver-rules=MAP * ~NOTFOUND',
      ],
    },
    firefox: {
      executablePath:
        process.env.FIREFOX_BIN || cache + '/firefox-1495/firefox/Nightly.app/Contents/MacOS/firefox',
      firefoxUserPrefs: { 'media.volume_scale': '0.0', 'network.dns.disablePrefetch': true },
    },
    webkit: { executablePath: process.env.WEBKIT_BIN || cache + '/webkit-2215/pw_run.sh' },
  };
  const browser = await pw[name].launch({ ...options[name], headless: true, timeout: 15000 });
  try {
    // WebKit simulates offline by rejecting even memory-only Blob reads.
    // All engines block network URLs below and load only data: modules.
    const context = await browser.newContext({
      offline: name !== 'webkit',
      acceptDownloads: false,
      serviceWorkers: 'block',
    });
    const files = {};
    for (const id of ['baseline', 'lab']) {
      const source = resolve(root, id === 'lab' ? 'public' : '../song-editor/public');
      files[id] = {};
      for (const f of ['landscape', 'song', 'midi', 'storage', 'encode', 'synth', 'engine']) {
        files[id][f] = readFileSync(resolve(source, f + '.js'), 'utf8');
      }
    }
    await context.route(/^https?:/, (r) => r.abort());
    const page = await context.newPage();
    await page.setContent(
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data: 'unsafe-eval'; connect-src blob:">`,
    );
    page.on('console', (m) => {
      if (m.type() === 'log') console.log(m.text());
    });
    await page.evaluate(async (files) => {
      // Some offline about:blank engines do not provide secure-context UUIDs.
      let id = 0;
      if (!crypto.randomUUID) crypto.randomUUID = () => 'test-track-' + ++id;
      const fail = () => {
        throw Error('No playback allowed');
      };
      window.AudioContext = window.webkitAudioContext = class {
        constructor() {
          fail();
        }
      };
      HTMLMediaElement.prototype.play = fail;
      if (!window.OfflineAudioContext) throw Error('OfflineAudioContext unavailable');
      window.modules = {};
      for (const [key, sources] of Object.entries(files)) {
        const urls = {},
          imports = {};
        for (const [name, src] of Object.entries(sources)) {
          // Only rebase local import paths. No application logic is changed.
          const code = src.replace(/from '\.\/(\w+)\.js'/g, (_, f) => "from '" + urls[f] + "'");
          urls[name] =
            'data:text/javascript;charset=utf-8,' + encodeURIComponent(code).replaceAll("'", '%27');
          imports[name] = await import(urls[name]);
        }
        modules[key] = imports;
      }
    }, files);
    console.log(name, browser.version());
    await run(page);
  } finally {
    await browser.close();
  }
}
