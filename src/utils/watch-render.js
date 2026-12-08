/**
 * Watch-mode renderer for snapshot commands (e.g. `al-control lines status --watch`).
 *
 * Renders in place on the main screen. Each tick sends:
 *   `\x1b[2J` — erase the visible display
 *   `\x1b[3J` — erase the scrollback / "saved lines" (xterm DECSED 3)
 *   `\x1b[H`  — home cursor to (1,1)
 *
 * The scrollback erase is the key bit: when a frame is taller than the
 * terminal viewport, the part that overflows scrolls into scrollback. Without
 * `\x1b[3J`, tops of past frames pile up across ticks. With it, scrollback is
 * purged each tick so only the current frame is ever visible.
 *
 * Side effect: any pre-existing scrollback above the command is also wiped
 * each tick. That's the trade-off for staying on the main screen instead of
 * using the alternate-screen buffer (which would hide the last frame on exit).
 *
 * The old frame stays on screen while the new one is gathered. `render` writes
 * to stdout as it pleases; this module collects what it writes and sends the
 * erase and the finished frame together. Erasing first would leave the screen
 * blank for as long as the read takes, which on a big factory is most of the
 * interval.
 *
 * If stdout isn't a TTY (e.g. piped to a file), falls back to plain append.
 *
 * `render` is invoked once per tick and may be async. Errors are not caught —
 * the loop is meant to halt on programmer mistakes, not silently spin.
 */

export const DEFAULT_WATCH_INTERVAL_SECS = 1;

const CLEAR_AND_HOME = '\x1b[2J\x1b[3J\x1b[H';

/**
 * Run `render` and return what it wrote to stdout, instead of showing it.
 *
 * stdout is swapped for the call and put back afterwards, even when `render`
 * throws. stderr is untouched, so a probe's warnings still appear as they
 * happen rather than waiting for the frame.
 *
 * @param {() => void | Promise<void>} render
 * @returns {Promise<string>} everything `render` wrote
 */
async function collectFrame(render) {
  const chunks = [];
  const write = process.stdout.write;
  process.stdout.write = (chunk, encoding, callback) => {
    chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(typeof encoding === 'string' ? encoding : 'utf8'));
    const done = typeof encoding === 'function' ? encoding : callback;
    if (typeof done === 'function') done();
    return true;
  };
  try {
    await render();
  } finally {
    process.stdout.write = write;
  }
  return chunks.join('');
}

/**
 * @param {{render: () => void | Promise<void>, interval_secs?: number}} opts
 */
export async function watchRender({ render, interval_secs = DEFAULT_WATCH_INTERVAL_SECS }) {
  process.on('SIGINT', () => { process.stdout.write('\n'); process.exit(0); });
  let is_first = true;

  while (true) {
    if (process.stdout.isTTY) {
      const frame = await collectFrame(render);
      const footer = `\nupdated ${new Date().toLocaleTimeString()} — refresh every ${interval_secs}s (Ctrl-C to stop)\n`;
      // One write: the erase and the new frame land in the same paint.
      process.stdout.write(`${is_first ? '' : CLEAR_AND_HOME}${frame}${footer}`);
    } else {
      await render();
      console.log(`\nupdated ${new Date().toLocaleTimeString()} — refresh every ${interval_secs}s (Ctrl-C to stop)`);
    }
    is_first = false;
    await new Promise((r) => setTimeout(r, interval_secs * 1000));
  }
}
