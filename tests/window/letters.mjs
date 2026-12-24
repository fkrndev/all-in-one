import { rmSync } from 'node:fs'; import { start } from './lib.mjs';
rmSync(process.env.FAKE_DEVIN_STATE, { force: true });
const h = await start('test h'), { until, js, id, cdp } = h, screen = `(document.querySelector('.screen:not([hidden]) .xterm-rows')?.innerText ?? '').replace(/\\u00a0/g, ' ')`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const enter = async () => { const k = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }; await cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...k }); await cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); };
await h.run(async () => {
  await js(`${id('toggle-terminal')}.click()`); await until('prompt', `/PS .*>/.test(${screen}.replace(/\\n/g, ''))`, 20000);
  for (const [name, wait, text] of [['directly', 0, 'x✓y'], ['after 2 dtk', 2000, 'x✓y'], ['again', 300, 'x✓y'], ['again', 300, 'x✓y'], ['other', 300, 'x→y'], ['other', 300, 'x日本y'], ['other', 300, 'xéy'], ['emoji', 300, 'x😀y']]) {
    await sleep(wait); await cdp('Input.insertText', { text: `cls; "[${text}]"` }); await sleep(250); await enter(); await sleep(700);
    const line = await js(`(${screen}.match(/^\\[.*\\]/m) ?? ['(empty)'])[0]`); console.log(line === `[${text}]` ? 'OK   ' : 'MISSING', name, text, '=>', line);
  }
  await cdp('Input.insertText', { text: 'cls; "$($PSVersionTable.PSVersion) in=$([Console]::InputEncoding.CodePage) psrl=$((Get-Module PSReadLine).Version)"' }); await enter(); await sleep(700); console.log(await js(`${screen}.trim().split('\\n')[0]`));
});
