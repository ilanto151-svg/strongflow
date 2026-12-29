import { createContext, useContext, useState, useEffect } from 'react';
import api from '../utils/api';
import { saveOfflineUser, loadOfflineUser, clearOfflineData, isNetworkError } from '../utils/offlineCache';
import { dropThisDevice } from '../utils/push';
import { flush as flushUsage, clearUsage } from '../utils/usage';

const AuthCtx = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser]   = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('om_token');
    if (!token) { setLoading(false); return; }
    api.get('/auth/me')
      .then(r => { setUser(r.data); saveOfflineUser(r.data); })
      .catch(async err => {
        if (isNetworkError(err)) {
          // No network: keep the login and use the saved patient account (if any).
          const cached = await loadOfflineUser();
          if (cached) setUser(cached);
        } else {
          localStorage.removeItem('om_token');
          clearOfflineData();
          dropThisDevice();
        }
      })
      .finally(() => setLoading(false));
  }, []);

  function login(token, userData) {
    localStorage.setItem('om_token', token);
    setUser(userData);
    clearOfflineData().then(() => saveOfflineUser(userData));
  }

  function logout() {
    // Stop "plan updated" notifications on this phone (uses the token before it is removed).
    dropThisDevice(localStorage.getItem('om_token'));
    flushUsage();   // sends what is waiting (reads the token before it is removed)
    clearUsage();
    localStorage.removeItem('om_token');
    clearOfflineData();
    setUser(null);
  }

  return (
    <AuthCtx.Provider value={{ user, loading, login, logout }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
