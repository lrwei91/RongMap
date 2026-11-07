const crypto = require('node:crypto');
const { getRequestIdentity } = require('../server-session');
const { requireDatabase, one, dbError } = require('../db');
const { sendError, methodNotAllowed } = require('./_response');

module.exports = async function handler(req, res) {
  try {
    const identity = await getRequestIdentity(req);
    const db = requireDatabase();
    if (req.method === 'POST') {
      const name = String(req.body?.name || '').trim().slice(0, 24);
      if (!name) throw dbError('标签名称不能为空', 400);
      const tag = await one(db, `INSERT INTO tags (id,space_id,name,created_by) VALUES ($1,$2,$3,$4)
        ON CONFLICT (space_id,name) DO NOTHING RETURNING *`, [crypto.randomUUID(), identity.spaceId, name, identity.user.id]);
      if (!tag) throw dbError('标签已存在', 409);
      return res.status(201).json(tag);
    }
    if (req.method === 'DELETE') {
      await db.query('DELETE FROM tags WHERE id=$1 AND space_id=$2', [req.query.id, identity.spaceId]);
      return res.status(200).json({ success: true });
    }
    return methodNotAllowed(res, ['POST', 'DELETE']);
  } catch (error) { return sendError(res, error); }
};
