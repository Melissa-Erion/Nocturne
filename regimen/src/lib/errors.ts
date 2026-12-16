/* Error reports: when something breaks on a user's device, a short report goes to public.client_errors and the
   owner gets an email (supabase/migrations/20261216000000_client_errors.sql). Only builds with the backend send
   anything (tests and on-device mode don't). Each distinct error is sent once per page load and at most 5 per load,
   so a loop can't flood anything. Reports carry the error text, the screen and the browser: no food, weight or
   other personal data. Sending never throws or affects the app. */
import { Platform } from 'react-native';
import { supabase } from './supabase';

export type ErrorKind = 'error' | 'rejection' | 'render';

const sent = new Set<string>();
let total = 0;
const MAX_PER_LOAD = 5;

/** Noise that isn't a bug in Regimen: lost connections, browser extensions, a known harmless browser warning. */
export function ignorable(message: string, stack = '') {
  return /ResizeObserver loop|^Script error\.?$|Failed to fetch|NetworkError|Load failed|Network request failed|The network connection was lost|AbortError|signal is aborted/i.test(message)
    || /(chrome|moz|safari)-extension:\/\//.test(stack);
}

const screen = () => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.pathname : '');

/** Send one report. Safe to call from anywhere, with anything that was thrown. */
export function reportError(kind: ErrorKind, err: unknown, where?: string) {
  if (!supabase) return;
  const e = err instanceof Error ? err : null;
  const message = String(e?.message || (typeof err === 'string' ? err : '') || 'Unknown error').slice(0, 500);
  const stack = String(e?.stack || '').slice(0, 4000);
  if (ignorable(message, stack)) return;
  const key = `${kind}:${message}`;
  if (sent.has(key) || total >= MAX_PER_LOAD) return;
  sent.add(key); total++;
  supabase.from('client_errors').insert({
    kind, message, stack: stack || null,
    screen: (where || screen()).slice(0, 200) || null,
    app_version: process.env.EXPO_PUBLIC_APP_VERSION || null,
    user_agent: Platform.OS === 'web' && typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 300) : `${Platform.OS} ${Platform.Version}`,
  }).then(() => {}, () => {});
}

let installed = false;
/** Catch errors that nothing else handles: uncaught exceptions and failed promises. */
export function installErrorReporting() {
  if (installed || !supabase) return;
  installed = true;
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    window.addEventListener('error', ev => reportError('error', ev.error || ev.message));
    window.addEventListener('unhandledrejection', ev => reportError('rejection', ev.reason));
    return;
  }
  const g = globalThis as unknown as { ErrorUtils?: { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void } };
  const prev = g.ErrorUtils?.getGlobalHandler();
  g.ErrorUtils?.setGlobalHandler((e, fatal) => { reportError('error', e); prev?.(e, fatal); });
}
