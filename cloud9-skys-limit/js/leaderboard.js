// Offline leaderboard + settings persistence (localStorage).
// Everything is local to the booth machine: no network, no accounts, and the
// board survives a refresh or a power cycle.

import { LEADERBOARD, DEFAULT_SETTINGS } from './config.js';

let memoryEntries = [];
let memorySettings = null;

function readRaw() {
  try {
    const raw = window.localStorage.getItem(LEADERBOARD.key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return memoryEntries;
  }
}

function writeRaw(list) {
  memoryEntries = list;
  try {
    window.localStorage.setItem(LEADERBOARD.key, JSON.stringify(list));
  } catch (err) { /* private mode: memory only */ }
}

export function loadEntries() {
  const list = readRaw().filter((e) => e && typeof e.score === 'number');
  return list.sort((a, b) => b.score - a.score || a.ts - b.ts);
}

export function addEntry(entry) {
  const list = readRaw();
  const item = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: String(entry.name || 'AAA').toUpperCase().slice(0, LEADERBOARD.nameLength).padEnd(LEADERBOARD.nameLength, 'A'),
    score: Math.round(entry.score || 0),
    chain: entry.chain || 0,
    time: entry.time || 0,
    grazes: entry.grazes || 0,
    closest: entry.closest == null ? null : entry.closest,
    seedCode: entry.seedCode || '',
    day: entry.day || '',
    ts: Date.now(),
  };
  list.push(item);
  list.sort((a, b) => b.score - a.score || a.ts - b.ts);
  const trimmed = list.slice(0, LEADERBOARD.maxEntries);
  writeRaw(trimmed);
  const today = todayBoard(trimmed, item.seedCode);
  const rank = today.findIndex((e) => e.id === item.id) + 1;
  return { item, rank: rank || null, list: trimmed };
}

export function todayBoard(entries, seedCodeValue) {
  return entries
    .filter((e) => e.seedCode === seedCodeValue)
    .sort((a, b) => b.score - a.score || a.ts - b.ts)
    .slice(0, LEADERBOARD.boardSize);
}

export function allTimeBoard(entries) {
  return [...entries].sort((a, b) => b.score - a.score || a.ts - b.ts).slice(0, LEADERBOARD.boardSize);
}

export function wouldQualify(entries, score, seedCodeValue) {
  if (score <= 0) return false;
  const board = todayBoard(entries, seedCodeValue);
  if (board.length < LEADERBOARD.boardSize) return true;
  return score > board[board.length - 1].score;
}

export function loadSettings() {
  try {
    const raw = window.localStorage.getItem(LEADERBOARD.settingsKey);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed) return { ...DEFAULT_SETTINGS, ...parsed };
  } catch (err) { /* ignore */ }
  return memorySettings ? { ...DEFAULT_SETTINGS, ...memorySettings } : { ...DEFAULT_SETTINGS };
}

export function saveSettings(settings) {
  memorySettings = { ...settings };
  try {
    window.localStorage.setItem(LEADERBOARD.settingsKey, JSON.stringify(settings));
  } catch (err) { /* ignore */ }
}

export function clearBoard() {
  writeRaw([]);
}

export function initials() {
  try { return window.localStorage.getItem('closecall.initials') || ''; } catch (err) { return ''; }
}

export function saveInitials(name) {
  try { window.localStorage.setItem('closecall.initials', name); } catch (err) { /* ignore */ }
}
