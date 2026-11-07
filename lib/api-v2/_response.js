function sendError(res, error) {
  const status = error.status || 500;
  if (status >= 500) console.error('API v2 error', { status, code: error.code || 'unknown' });
  const body = { error: status >= 500 ? '服务器暂时不可用' : error.message };
  if (status === 409 && error.latest) body.latest = error.latest;
  if (status === 409 && error.existing) body.existing = error.existing;
  if (status === 409 && error.localSummary) body.localSummary = error.localSummary;
  return res.status(status).json(body);
}

function methodNotAllowed(res, methods) {
  res.setHeader('Allow', methods.join(', '));
  return res.status(405).json({ error: '方法不允许' });
}

module.exports = { sendError, methodNotAllowed };
