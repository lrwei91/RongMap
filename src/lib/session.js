const KEY = 'rongmap:session';

export function getAccessToken() {
  try { return localStorage.getItem(KEY) || ''; }
  catch { return ''; }
}

export async function signInWithUsername(username) {
  const response = await fetch('/api/v2/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || '登录失败');
    error.status = response.status;
    throw error;
  }
  if (!data.access_token) throw new Error('登录会话初始化失败');
  localStorage.setItem(KEY, data.access_token);
  return data;
}
