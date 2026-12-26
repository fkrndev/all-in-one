// Recognizes API keys in pasted text, so that they can go to an .env file instead of the conversation.

// Only whole words with a documented beginning and length: a wrong guess would get in the way of ordinary pasting.
const SHAPES = [
  ['OPENROUTER_API_KEY', /^sk-or-v1-[0-9a-f]{64}$/], ['ANTHROPIC_API_KEY', /^sk-ant-(?:api03|admin01)-[\w-]{93}AA$/], ['CLAUDE_CODE_OAUTH_TOKEN', /^sk-ant-oat01-[\w-]{80,120}$/],
  ['OPENAI_API_KEY', /^sk-(?:proj|svcacct|admin)-(?:[\w-]{74}|[\w-]{58})T3BlbkFJ(?:[\w-]{74}|[\w-]{58})$/], ['OPENAI_API_KEY', /^sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/],
  ['GITHUB_TOKEN', /^gh[pousr]_[A-Za-z0-9]{36}$/], ['GITHUB_TOKEN', /^github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}$/], ['GOOGLE_API_KEY', /^AIza[\w-]{35}$/], ['GROQ_API_KEY', /^gsk_[A-Za-z0-9]{52}$/],
  ['XAI_API_KEY', /^xai-[A-Za-z0-9]{80}$/], ['HF_TOKEN', /^hf_[A-Za-z]{34}$/], ['REPLICATE_API_TOKEN', /^r8_[A-Za-z0-9]{37}$/], ['STRIPE_SECRET_KEY', /^(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{24,247}$/],
  ['NPM_TOKEN', /^npm_[A-Za-z0-9]{36}$/], ['LINEAR_API_KEY', /^lin_api_[A-Za-z0-9]{40}$/], ['SENDGRID_API_KEY', /^SG\.[\w-]{22}\.[\w-]{43}$/], ['AWS_ACCESS_KEY_ID', /^(?:AKIA|ASIA)[A-Z0-9]{16}$/],
];
const NAME = /^(?:export\s+|\$env:)?([A-Za-z_]\w*)\s*[=:]\s*(.+)$/, SECRET = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD)$/i;
const bare = (text) => text.trim().replace(/;$/, '').replace(/^(["'`])(.*)\1$/, '$2');

/** `{ keys: [{ name, value }], rest }`: the keys in `text`, one per line, and the text without those lines. */
export function keysIn(text) {
  const keys = [], rest = [];
  if (text.length > 20_000) return { keys, rest: text };
  for (const line of text.split(/\r?\n/)) {
    const pair = line.trim().match(NAME), value = bare(pair ? pair[2] : line), known = SHAPES.find(([, shape]) => shape.test(value))?.[0];
    // A name that says so is enough when the value looks random; what every visitor of a site gets to see is no secret.
    const named = pair && SECRET.test(pair[1]) && value.length >= 16 && !/\s|[<>(){}$]/.test(value) && /\d/.test(value) && /[A-Za-z]/.test(value);
    if (/^(?:VITE|NEXT_PUBLIC|PUBLIC|REACT_APP|EXPO_PUBLIC)_/.test(pair?.[1] ?? '') || !(known || named)) { rest.push(line); continue; }
    let name = pair?.[1] ?? known, n = 2;
    while (keys.some((k) => k.name === name && k.value !== value)) name = `${pair?.[1] ?? known}_${n++}`;
    if (!keys.some((k) => k.name === name)) keys.push({ name, value });
  }
  return { keys, rest: keys.length ? rest.join('\n').trim() : text };
}
/** Enough to recognize a key, not enough to use it. */
export const veiled = (value) => `${value.slice(0, 6)}…${value.slice(-3)}`;
