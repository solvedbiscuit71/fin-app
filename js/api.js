'use strict';

async function apiRequest(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    throw new Error('Could not reach the server.');
  }
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const payload = await response.json();
      if (payload && typeof payload.error === 'string' && payload.error) message = payload.error;
    } catch (_) { /* keep fallback */ }
    throw new Error(message);
  }
  if (response.status === 204) return null;
  return response.json();
}
