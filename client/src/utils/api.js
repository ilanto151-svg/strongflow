import axios from 'axios';
import { clearOfflineData } from './offlineCache';
import { dropThisDevice } from './push';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL + '/api'
});

api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('om_token');
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

api.interceptors.response.use(
  r => r,
  err => {
    // A 401 on a sign-in attempt (wrong code, unknown phone) is shown on the screen;
    // only a 401 on a signed-in request means the login ended.
    const isSignIn = /\/auth\/(patient|therapist)\/(login|forgot|forgot-pin|setup|reset)/.test(err.config?.url || '');
    if (err.response?.status === 401 && !isSignIn) {
      localStorage.removeItem('om_token');
      Promise.all([clearOfflineData(), dropThisDevice()]).finally(() => { window.location.href = '/'; });
    }
    return Promise.reject(err);
  }
);

export default api;
// redeploy