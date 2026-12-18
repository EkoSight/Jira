import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, tokenStore, setUnauthorizedHandler } from '../api/client.js';
import { workspaceCache } from '../lib/workspace.js';
import { REFRESH_MS, applyBranding, cachedBranding, fetchBranding, rememberLook, resolveMode, storedAccent, storedMode } from '../lib/brand.js';
import { clearPhotoVersions, loadPhotoVersions } from '../lib/photos.js';
import { clearOfflineCopies } from '../lib/offline.js';
import { accessChanged, signInRefused } from '../lib/access.js';
import { clearLibraryAccess } from '../lib/libraryAccessCache.js';

const AuthContext = createContext(null);
const ToastContext = createContext(null);
const RefDataContext = createContext(null);

// ---------------------------------------------------------------- toasts

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const counter = useRef(0);

  const push = useCallback((message, tone = 'info') => {
    const id = (counter.current += 1);
    setToasts((current) => [...current, { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), 4500);
  }, []);

  const value = useMemo(
    () => ({
      info: (m) => push(m, 'info'),
      success: (m) => push(m, 'success'),
      // amber: done, with something worth knowing (a library copy of a link anyone can open)
      warning: (m) => push(m, 'warning'),
      error: (m) => push(typeof m === 'string' ? m : m?.message || 'Something went wrong', 'error'),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

// ---------------------------------------------------------------- auth

// how often the app checks the signed-in person's access again
const RECHECK_EVERY_MS = 3 * 60_000;
const RECHECK_MIN_MS = 30_000;
// opening the app gives the server this long to answer the sign-in check
const SIGN_IN_CHECK_MS = 15_000;
// gaps between tries while the server cannot be reached
const RETRY_GAPS_MS = [5_000, 15_000, 30_000, 60_000];

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // set when opening the app could not reach the server (the sign-in is kept)
  const [bootError, setBootError] = useState(null);
  // the sign-in checks (below): numbered, so signing out or in drops the answer
  // to one still on its way
  const checkSeq = useRef(0);
  const inFlight = useRef(false);
  const [retrying, setRetrying] = useState(false);

  const signOut = useCallback(() => {
    checkSeq.current += 1;
    inFlight.current = false;
    setRetrying(false);
    tokenStore.clear();
    clearPhotoVersions();
    // the cached copy of My workspace, and every offline copy of API reads,
    // belong to this sign-in only
    workspaceCache.clear();
    clearOfflineCopies();
    // what the library showed this person is asked again by the next sign-in
    clearLibraryAccess();
    setBootError(null);
    setUser(null);
    // a check it cuts short (a refusal at open, say) no longer clears this itself
    setLoading(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      tokenStore.clear();
      workspaceCache.clear();
      clearOfflineCopies();
      clearLibraryAccess();
      setBootError(null);
      setUser(null);
    });
  }, []);

  // Opening the app checks the saved sign-in with the server. Only the server
  // saying it is no good (401, or 403 for a switched-off account) signs the
  // person out. No network, the server restarting or a gateway's error page
  // keep the sign-in: the app says it cannot reach the server and tries again.
  // Checks are numbered, so a late answer to an older one never overrides a
  // newer one, and a retry keeps that screen up (with "Trying…") instead of
  // the full-screen loader.
  const userRef = useRef(null);
  userRef.current = user;
  const checkSignIn = useCallback(({ retry = false } = {}) => {
    if (!tokenStore.get()) {
      setBootError(null);
      setLoading(false);
      return;
    }
    if (retry && (inFlight.current || userRef.current)) return;
    const mine = ++checkSeq.current;
    inFlight.current = true;
    if (retry) setRetrying(true);
    else setLoading(true);
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), SIGN_IN_CHECK_MS) : null;
    api
      .me(controller ? { signal: controller.signal } : undefined)
      .then((data) => {
        if (mine !== checkSeq.current) return;
        setBootError(null);
        setUser(data.user);
      })
      .catch((err) => {
        if (mine !== checkSeq.current) return;
        if (signInRefused(err)) signOut();
        else if (!userRef.current) setBootError(err || new Error('Cannot reach the server'));
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
        if (mine !== checkSeq.current) return;
        inFlight.current = false;
        setRetrying(false);
        setLoading(false);
      });
  }, [signOut]);
  useEffect(() => { checkSignIn(); }, [checkSignIn]);

  // while it cannot reach the server: try again when the network or the app
  // comes back, and on its own after 5, 15 and 30 seconds, then every minute
  // while the app is in view
  const stuck = Boolean(bootError) && !user;
  useEffect(() => {
    if (!stuck) return undefined;
    let attempt = 0;
    let timer = null;
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      timer = setTimeout(() => {
        attempt += 1;
        checkSignIn({ retry: true });
        schedule();
      }, RETRY_GAPS_MS[Math.min(attempt, RETRY_GAPS_MS.length - 1)]);
    };
    const again = () => {
      if (document.visibilityState !== 'hidden') checkSignIn({ retry: true });
      schedule();
    };
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', again);
    schedule();
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [stuck, checkSignIn]);

  // What a person may do can change while TaskFlow is open (an administrator
  // gives them a new role, or takes a permission away). The app checks again
  // when it comes back into view and every few minutes, so the change reaches
  // an installed app without signing out. Only a change in access replaces the
  // copy here, which also reloads the team list and the other shared lists.
  const lastCheck = useRef(0);
  useEffect(() => {
    if (!user) return undefined;
    const recheck = (force = false) => {
      if (!tokenStore.get()) return;
      if (!force && Date.now() - lastCheck.current < RECHECK_MIN_MS) return;
      lastCheck.current = Date.now();
      api.me()
        .then((data) => {
          if (!data?.user) return;
          setUser((current) => (current && !accessChanged(current, data.user) ? current : { ...current, ...data.user }));
        })
        .catch(() => {}); // offline, or signed out (handled where requests are made)
    };
    lastCheck.current = Date.now();
    const timer = setInterval(() => recheck(true), RECHECK_EVERY_MS);
    const back = () => { if (document.visibilityState === 'visible') recheck(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [user?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const signIn = useCallback(async (email, password) => {
    const data = await api.login(email, password);
    checkSeq.current += 1;
    inFlight.current = false;
    setRetrying(false);
    // a new sign-in starts with no offline copies from anyone before
    await clearOfflineCopies();
    tokenStore.set(data.token);
    setUser(data.user);
    return data.user;
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      bootError,
      retrying,
      retrySignIn: () => checkSignIn({ retry: true }),
      signIn,
      signOut,
      setUser,
      can: (permission) => Boolean(user?.permissions?.includes(permission)),
      canAny: (...permissions) => permissions.some((p) => user?.permissions?.includes(p)),
    }),
    [user, loading, bootError, retrying, checkSignIn, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);

// ---------------------------------------------------------------- reference data

/**
 * Departments, statuses and people barely change but are needed on nearly every
 * screen, so they are fetched once and refreshed on demand.
 */
export function RefDataProvider({ children }) {
  const { user } = useAuth();
  const [data, setData] = useState({ departments: [], statuses: [], users: [], usersError: null, settings: null });
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    if (!user) return;
    const [departments, statuses, users, settings] = await Promise.all([
      api.departments().catch(() => ({ departments: [] })),
      api.statuses().catch(() => ({ statuses: [] })),
      // why the team list could not load, so pickers can say so instead of showing nothing
      api.users().catch((err) => ({ users: [], error: err?.status === 403 ? 'NO_PERMISSION' : 'UNAVAILABLE' })),
      api.settings().catch(() => ({ settings: null })),
    ]);
    loadPhotoVersions({ force: true });
    setData({
      departments: departments.departments || [],
      statuses: statuses.statuses || [],
      users: users.users || [],
      usersError: users.error || null,
      settings: settings.settings || null,
    });
    setReady(true);
  }, [user]);

  useEffect(() => {
    if (user) refresh();
    else setReady(false);
  }, [user, refresh]);

  const value = useMemo(
    () => ({
      ...data,
      ready,
      refresh,
      departmentById: Object.fromEntries(data.departments.map((d) => [d.id, d])),
      statusById: Object.fromEntries(data.statuses.map((s) => [s.id, s])),
      userById: Object.fromEntries(data.users.map((u) => [u.id, u])),
    }),
    [data, ready, refresh],
  );

  return <RefDataContext.Provider value={value}>{children}</RefDataContext.Provider>;
}

export const useRefData = () => useContext(RefDataContext);

// ---------------------------------------------------------------- misc hooks

export function useOnlineStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

// ---------------------------------------------------------------- branding and look

const BrandContext = createContext(null);

/**
 * The organisation's name, colours and logos, and the person's own look
 * (light, dark or match the device; an optional accent). Their saved choice
 * follows them to every device; the organisation's changes arrive without a
 * redeploy (checked on return to the app and every two minutes).
 */
export function BrandingProvider({ children }) {
  const { user, setUser } = useAuth();
  const [branding, setBranding] = useState(cachedBranding);
  const [mode, setModeState] = useState(() => user?.theme_mode || storedMode());
  const [accent, setAccentState] = useState(() => (user ? user.theme_accent ?? null : storedAccent()));

  // a person's saved look wins once they are signed in
  useEffect(() => {
    if (!user) return;
    if (user.theme_mode) setModeState(user.theme_mode);
    setAccentState(user.theme_accent ?? null);
  }, [user?.id, user?.theme_mode, user?.theme_accent]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    applyBranding(branding, { mode, accent });
    rememberLook({ mode, accent });
    if (mode !== 'SYSTEM' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const follow = () => applyBranding(branding, { mode, accent });
    mq.addEventListener?.('change', follow);
    return () => mq.removeEventListener?.('change', follow);
  }, [branding, mode, accent]);

  const refresh = useCallback(() => fetchBranding()
    .then((b) => setBranding((current) => (JSON.stringify(current) === JSON.stringify(b) ? current : b)))
    .catch(() => {}), []);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    const back = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [refresh]);

  const savePrefs = useCallback(async (changes) => {
    if (!tokenStore.get()) return;
    try {
      const saved = await api.put('/auth/me/preferences', changes);
      setUser((u) => (u ? { ...u, ...saved } : u));
    } catch { /* kept in this browser; saved to the account next time */ }
  }, [setUser]);

  const value = useMemo(() => {
    const setMode = (m) => { setModeState(m); savePrefs({ theme_mode: m }); };
    const setAccent = (a) => { setAccentState(a || null); savePrefs({ theme_accent: a || null }); };
    return {
      branding, setBranding, refresh, mode, accent, setMode, setAccent,
      resolved: resolveMode(mode),
      toggle: () => setMode(resolveMode(mode) === 'dark' ? 'LIGHT' : 'DARK'),
    };
  }, [branding, refresh, mode, accent, savePrefs]);
  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
}

export const useBranding = () => useContext(BrandContext);

/** [light|dark, switch] for the top bar's quick switch. */
export function useTheme() {
  const b = useContext(BrandContext);
  return [b.resolved, b.toggle];
}
