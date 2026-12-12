/**
 * Drives the preview in a real Chrome over the DevTools protocol, at a phone's
 * size, typing on the page instead of pasting state into it.
 *
 * A capture of a quantity box is only worth something if the number got there
 * the way a person's finger gets it there: a click on the step, a click on the
 * line, then keystrokes into the box. This does exactly that and reads back what
 * the box holds and what the screen would send.
 *
 *   node preview/phone-capture.mjs http://127.0.0.1:8123/preview/
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.argv[2] ?? 'http://127.0.0.1:8123/preview/';
const outDir = process.argv[3] ?? '/downloads';
const PORT = 9333;
// Desktop-mode metrics at a phone's size: the mobile flag crops the capture
// surface a little narrower than the layout, which cuts the right edge off the
// picture even when the page itself fits.
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: false };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForDevtools() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const targets = await response.json();
      const page = targets.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  throw new Error('Chrome never opened its debugging port');
}

function connect(wsUrl) {
  const socket = new WebSocket(wsUrl);
  const pending = new Map();
  let nextId = 1;
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    const resolver = pending.get(message.id);
    if (!resolver) return;
    pending.delete(message.id);
    if (message.error) resolver.reject(new Error(JSON.stringify(message.error)));
    else resolver.resolve(message.result);
  });
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('error', reject);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  return { ready, send, close: () => socket.close() };
}

async function main() {
  const chrome = spawn('google-chrome', [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--remote-debugging-port=${PORT}`,
    '--user-data-dir=/tmp/chrome-phone-capture',
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore'] });

  const results = {};
  try {
    const wsUrl = await waitForDevtools();
    const cdp = connect(wsUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', PHONE);
    // A headless page is not the focused window, so keystrokes go nowhere until
    // the browser is told to treat it as focused.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.send('Page.bringToFront');

    const evaluate = async (expression) => {
      const result = await cdp.send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description ?? 'evaluate failed');
      }
      return result.result.value;
    };

    const waitFor = async (expression, label) => {
      for (let i = 0; i < 80; i += 1) {
        if (await evaluate(expression)) return;
        await sleep(100);
      }
      throw new Error(`Timed out waiting for ${label}`);
    };

    const clickByText = (text) =>
      evaluate(`(() => {
        const button = [...document.querySelectorAll('button')]
          .find((b) => b.textContent.trim() === ${JSON.stringify(text)});
        if (!button) return 'missing';
        button.click();
        return 'clicked';
      })()`);

    const shoot = async (name) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const file = path.join(outDir, name);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    };

    const load = async (query) => {
      await cdp.send('Page.navigate', { url: `${baseUrl}${query}` });
      await waitFor("document.querySelector('#root')?.children.length > 0", query);
      await sleep(300);
    };

    // ---- a stock transfer line: type 1.25 kg on the phone -------------------
    await load('?screen=transfer&locale=en');
    // Pick the two ends the way a person does, from the two dropdowns.
    results.pickedWarehouses = await evaluate(`(() => {
      const pick = (index, value) => {
        const select = document.querySelectorAll('select')[index];
        const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
        setter.call(select, value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
        return select.value;
      };
      return JSON.stringify([pick(0, 'wh-main'), pick(1, 'wh-branch')]);
    })()`);
    await sleep(150);
    results.transferNext = await clickByText('Next');
    await waitFor("[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Add Line')", 'lines step');
    results.transferAddLine = await clickByText('Add Line');
    await waitFor("Boolean(document.querySelector('input[aria-label=\"Quantity to move on line 1\"]'))", 'quantity box');

    // A product on the line, so the transfer can actually be created.
    await evaluate(`(() => {
      // The product box is the line's text field; the quantity box is the one
      // that asks for a decimal keypad.
      const input = document.querySelector('input.form-input:not([inputmode])');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'product-1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input.value;
    })()`);

    // Tapping a number that is already there and typing over it: the box opens
    // on 1 and the person means 1.25, so the old figure is selected first.
    await evaluate(`(() => {
      const box = document.querySelector('input[aria-label="Quantity to move on line 1"]');
      box.focus();
      box.select();
      return box.value;
    })()`);
    // Real keystrokes through the browser's input pipeline, not a value written
    // into the box from the outside.
    for (const character of '1.25') {
      await cdp.send('Input.insertText', { text: character });
      await sleep(60);
    }
    await evaluate("document.querySelector('input[aria-label=\"Quantity to move on line 1\"]').blur()");
    await sleep(200);

    results.typedQuantity = await evaluate("document.querySelector('input[aria-label=\"Quantity to move on line 1\"]').value");
    results.inputMode = await evaluate("document.querySelector('input[aria-label=\"Quantity to move on line 1\"]').getAttribute('inputmode')");
    results.transferLinesShot = await shoot('phone-transfer-125.png');
    results.transferFit = await evaluate(`(() => {
      const modal = document.querySelector('.modal');
      const remove = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Remove');
      const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Confirm');
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right) }; };
      return JSON.stringify({
        clientWidth: document.documentElement.clientWidth,
        modal: box(modal),
        modalScrollWidth: modal.scrollWidth,
        remove: box(remove),
        confirm: box(confirm),
      });
    })()`);

    results.transferConfirm = await clickByText('Confirm');
    await sleep(600);
    results.transferBodyAfterConfirm = (await evaluate('document.body.innerText')).slice(0, 400);
    await waitFor("document.body.textContent.includes('Lines: 1')", 'confirm step');
    await sleep(300);
    results.sentTransfer = await evaluate('JSON.stringify(globalThis.__recorded ?? [])');
    results.transferConfirmShot = await shoot('phone-transfer-confirm.png');

    // ---- a stock adjustment: 0.25 kg out, with no minus key -----------------
    await load('?screen=adjust&locale=en');
    await waitFor("Boolean(document.querySelector('input[aria-label=\"Size of the change\"]'))", 'delta box');
    await evaluate("document.querySelector('input[aria-label=\"Size of the change\"]').focus()");
    for (const character of '0.25') {
      await cdp.send('Input.insertText', { text: character });
      await sleep(60);
    }
    await sleep(150);
    results.adjustTakeOut = await clickByText('Take out');
    await sleep(250);
    results.adjustHint = await evaluate("document.querySelector('.form-hint')?.textContent ?? ''");
    results.adjustDelta = await evaluate(`(() => {
      const pressed = [...document.querySelectorAll('button[aria-pressed="true"]')].map((b) => b.textContent.trim());
      return JSON.stringify(pressed);
    })()`);
    results.adjustShot = await shoot('phone-adjust-025.png');
    results.layout = await evaluate(`(() => {
      const sheet = document.querySelector('.modal');
      const rect = sheet.getBoundingClientRect();
      return JSON.stringify({
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        sheet: { left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) },
        sheetScrollWidth: sheet.scrollWidth,
        rootWidth: document.querySelector('#root').getBoundingClientRect().width,
      });
    })()`);

    cdp.close();
  } catch (error) {
    results.failure = String(error);
    console.log(JSON.stringify(results, null, 2));
    throw error;
  } finally {
    chrome.kill('SIGKILL');
  }

  console.log(JSON.stringify(results, null, 2));
}

await main();
