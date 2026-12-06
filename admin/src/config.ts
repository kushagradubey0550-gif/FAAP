/** The single place the app's display name and API location are configured. */
export const APP_NAME: string = import.meta.env.VITE_APP_NAME || 'FAP';
export const API_URL: string = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '');
