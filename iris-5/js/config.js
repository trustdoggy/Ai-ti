// Handnote — shared constants (models, avatars, voices, links).
// Facts below come from the Sign-Speak API docs (docs.sign-speak.com) and the
// published pricing table (client.sign-speak.com/portal/pricing), read 2026-12-19.

export const APP = {
  name: 'Handnote',
  version: '1.0.0',
  tagline: 'Family voice notes, in everyone’s language.',
  event: 'The IRIS 5 Hackathon (Sign-Speak)',
};

export const LINKS = {
  live: 'https://trustdoggy.github.io/Ai-ti/iris-5/',
  repo: 'https://github.com/trustdoggy/Ai-ti/tree/gh-pages/iris-5',
  signSpeak: 'https://www.sign-speak.com/hackathon',
  docs: 'https://docs.sign-speak.com',
  portal: 'https://client.sign-speak.com',
};

// Base URL of the Sign-Speak REST API (all endpoints live under /v1).
export const API_BASE = 'https://api.sign-speak.com/v1';
// Same-origin proxy exposed by server.mjs (used when SIGN_SPEAK_API_KEY is set on the server).
export const PROXY_BASE = '/api/sign-speak';

// IRIS 5 recognition models. Batch prices in USD per minute of input.
export const SLR_MODELS = [
  { id: 'iris.5.glimpse', label: 'IRIS 5 Glimpse', note: 'Fastest · short phrases', batchPerMin: 0.05, realtimePerMin: 0.075 },
  { id: 'iris.5.glance', label: 'IRIS 5 Glance', note: 'Balanced (default)', batchPerMin: 0.125, realtimePerMin: 0.25 },
  { id: 'iris.5.view', label: 'IRIS 5 View', note: 'More accurate · slower', batchPerMin: 0.2, realtimePerMin: 0.4 },
  { id: 'iris.5.gaze', label: 'IRIS 5 Gaze', note: 'Most accurate on long video', batchPerMin: 0.3, realtimePerMin: 0.6 },
];

// Avatars that signing-video generation accepts (GET /avatars lists them live).
// v2 subjects support a replaced backdrop ("solid" / "transparent").
export const AVATARS = [
  { id: 'v2-subject-2', label: 'v2-subject-2 · female (default)', v2: true },
  { id: 'v2-subject-1', label: 'v2-subject-1 · male', v2: true },
  { id: 'v2-subject-3', label: 'v2-subject-3', v2: true },
  { id: 'default-female', label: 'default-female (legacy)', v2: false },
  { id: 'default-male', label: 'default-male (legacy)', v2: false },
];

export const VOICES = [
  { id: 'default-female', label: 'default-female' },
  { id: 'default-male', label: 'default-male' },
];

// Non-IRIS model aliases used by the other endpoints.
export const MODELS = {
  slg: 'slg.3.md', // signing avatar video generation
  asr: 'asr.1', // speech to text
  tts: 'tts.1', // text to speech
};

// Avatar backdrop used for generated signing videos (v2 avatars support "solid").
export const AVATAR_BACKGROUND = { background: 'solid', backgroundColor: '#F6EEE2' };

export const DEFAULT_SETTINGS = {
  mode: 'demo', // 'demo' | 'live'
  model: 'iris.5.glance',
  avatar: 'v2-subject-2',
  voice: 'default-female',
  textScale: 1,
  rememberKey: true,
};

// Demo pacing (ms). `?fast=1` in the URL or window.__HANDNOTE_FAST__ shortens
// every simulated wait so automated tests stay quick.
export const DEMO_DELAYS = [350, 450, 900, 450, 450];
