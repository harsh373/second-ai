import { isAxiosError } from 'axios';

export function errorMessage(err: unknown): string {
  if (isAxiosError(err)) {
    if (err.response) {
      const data: unknown = err.response.data;
      const detail =
        typeof data === 'object' &&
        data !== null &&
        'error' in data &&
        typeof data.error === 'string'
          ? data.error
          : err.response.statusText;
      return `${err.response.status} ${detail}`.trim();
    }
    if (err.code === 'ECONNABORTED') return 'Request timed out';
    return 'Network error: API is down or the request was blocked by CORS';
  }
  return err instanceof Error ? err.message : 'Unknown error';
}