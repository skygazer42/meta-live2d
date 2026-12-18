import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/embed.js', import.meta.url), 'utf8');

test('avatar embed keeps its frame while toggling and replaces it for a new project', () => {
    const frames = [];
    const buttons = [];
    const listeners = new Map();
    let expire;
    const element = tag => ({
        tag, style: {}, setAttribute(key, value) { this[key] = value; },
        append(child) { if (child.tag === 'iframe') frames.push(child); },
        remove() { this.removed = true; },
        addEventListener() {},
        appendChild(child) { this.append(child); },
        contentWindow: { messages: [], postMessage(message, origin) { this.messages.push({ ...message, origin }); } },
    });
    const window = {
        sentioConfig: { baseUrl: 'https://assistant.test', displayMode: 'avatar', appId: 'alpha', pageId: 'overview' },
        location: { origin: 'https://site.test' },
        addEventListener(name, callback) { listeners.set(name, callback); },
    };
    const document = {
        body: element('body'),
        getElementById: () => null,
        createElement(tag) {
            const node = element(tag);
            if (tag === 'button') buttons.push(node);
            return node;
        },
        addEventListener() {},
        readyState: 'complete',
    };
    vm.runInNewContext(source, { window, document, URL, console, setTimeout: callback => { expire = callback; }, clearTimeout() {} });
    assert.equal(frames.length, 1);
    const [alpha] = frames;
    assert.equal(new URL(alpha.src).pathname, '/sentio/alpha');
    expire();
    assert.equal(alpha.style.display, 'none');
    assert.equal(buttons[0].hidden, false);
    assert.match(buttons[0].textContent, /暂不可用/);
    const receive = (frame, origin, type) => listeners.get('message')({
        source: frame.contentWindow, origin, data: { channel: 'sentio-widget', type },
    });
    receive(alpha, 'https://assistant.test', 'ready');
    assert.equal(buttons[0].hidden, true);
    receive(alpha, 'https://unrelated.test', 'expand');
    assert.equal(alpha.contentWindow.messages.some(message => message.open), false);
    receive(alpha, 'https://assistant.test', 'expand');
    assert.equal(alpha.contentWindow.messages.at(-1).open, true);
    window.SentioWidget.setContext({ appId: 'alpha', pageId: 'deployment' });
    assert.equal(frames.length, 1);
    assert.equal(alpha.contentWindow.messages.at(-1).pageId, 'deployment');
    receive(alpha, 'https://assistant.test', 'collapse');
    assert.equal(alpha.contentWindow.messages.at(-1).open, false);
    assert.equal(alpha.style.width, '144px');
    listeners.get('message')({source:alpha.contentWindow, origin:'https://assistant.test', data:{channel:'sentio-widget',type:'bubble',visible:true}});
    assert.equal(alpha.style.width, 'min(360px, calc(100vw - 24px))');
    listeners.get('message')({source:alpha.contentWindow, origin:'https://unrelated.test', data:{channel:'sentio-widget',type:'bubble',visible:false}});
    assert.equal(alpha.style.width, 'min(360px, calc(100vw - 24px))');
    window.SentioWidget.setContext({ appId: 'beta' });
    assert.equal(alpha.removed, true);
    assert.equal(alpha.contentWindow.messages.at(-1).type, 'dispose');
    assert.equal(frames.length, 2);
    assert.equal(new URL(frames[1].src).pathname, '/sentio/beta');
});
