import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { api, getToken, setToken } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!getToken()) {
        setLoading(false);
        return;
      }
      try {
        const { user: me } = await api('/auth/me');
        if (!cancelled) setUser(me);
      } catch {
        setToken(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    const onUnauthorized = () => setUser(null);
    window.addEventListener('aca:unauthorized', onUnauthorized);
    return () => {
      cancelled = true;
      window.removeEventListener('aca:unauthorized', onUnauthorized);
    };
  }, []);

  const authenticate = useCallback(async (path, body) => {
    const res = await api(path, { method: 'POST', body });
    if (res.pending) return res; // signed up, but awaiting admin approval — no session yet
    if (res.twoFactorRequired) return res; // password was right; a second factor is still needed
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const value = {
    user,
    loading,
    signIn: (body) => authenticate('/auth/login', body),
    signUp: (body) => authenticate('/auth/register', body),
    signOut,
    updateUser: setUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};
