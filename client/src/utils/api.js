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
    if (err.response?.status === 401) {
      localStorage.removeItem('om_token');
      Promise.all([clearOfflineData(), dropThisDevice()]).finally(() => { window.location.href = '/'; });
    }
    return Promise.reject(err);
  }
);

export default api;
// redeploy