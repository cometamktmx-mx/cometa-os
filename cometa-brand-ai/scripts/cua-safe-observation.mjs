// Reference implementation for observations on credential-bearing screens.
// It never returns source text. Keep this list closed; review any additions.
const BUTTONS = Object.freeze({
  cancel: 'Cancel',
  deleteSecret: 'Delete secret',
  removeBypass: 'Remove Bypass',
  verifyCode: 'Verify Code',
  enter: 'Ingresar',
});

const FLAGS = Object.freeze({
  noCustomSecrets: 'No custom secrets created',
});

/** Return only fixed keys, unique numeric control indices, and fixed flags. */
export function observeSensitiveAX(state) {
  const buttons = Object.fromEntries(Object.keys(BUTTONS).map((key) => [key, null]));
  const counts = Object.fromEntries(Object.keys(BUTTONS).map((key) => [key, 0]));
  const flags = Object.fromEntries(Object.keys(FLAGS).map((key) => [key, false]));
  if (typeof state !== 'string') return { buttons, flags };

  for (const line of state.split(/\r?\n/)) {
    // Fully anchored: secret text in a button name, value, URL or suffix cannot match.
    const button = /^\s*(\d{1,6}) (?:botón|button) ([^\r\n]+)$/.exec(line);
    if (button) {
      for (const [key, label] of Object.entries(BUTTONS)) {
        if (button[2] !== label) continue;
        counts[key] += 1;
        buttons[key] = counts[key] === 1 ? Number(button[1]) : null;
      }
    }
    const text = /^\s*\d{1,6} (?:texto|text) ([^\r\n]+)$/.exec(line);
    if (text) {
      for (const [key, label] of Object.entries(FLAGS)) {
        if (text[1] === label) flags[key] = true;
      }
    }
  }
  return { buttons, flags };
}
