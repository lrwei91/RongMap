const { getRequestIdentity, requireAdmin } = require('../server-session');
const { requireDatabase, rows, one } = require('../db');
const { sendError, methodNotAllowed } = require('./_response');

const VIDEO_ID_RE = /^[0-9]{5,30}$/;

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET' && req.method !== 'DELETE') return methodNotAllowed(res, ['GET', 'DELETE']);
  try {
    const identity = await getRequestIdentity(req);
    requireAdmin(identity);
    const db = requireDatabase();
    const ids = [identity.spaceId, identity.user.id];
    if (req.method === 'DELETE') {
      const id = String(req.query?.id || '').trim();
      if (!VIDEO_ID_RE.test(id)) return res.status(400).json({ error: '推荐编号无效' });
      const deleted = await one(db, `UPDATE friend_recommendations
          SET deleted_at = COALESCE(deleted_at, now()),
              changed_at = CASE WHEN deleted_at IS NULL THEN now() ELSE changed_at END
          WHERE space_id=$1 AND owner_id=$2 AND video_id=$3
          RETURNING video_id AS "id", deleted_at AS "deletedAt"`, [...ids, id]);
      if (!deleted) return res.status(404).json({ error: '推荐不存在' });
      return res.status(200).json({ ok: true, id: deleted.id, deletedAt: deleted.deletedAt });
    }
    const items = await rows(db, `SELECT video_id AS "id", title, shop_name AS "shopName", status, clue,
            address, latitude, longitude,
            to_char(shared_on,'YYYY-MM-DD') AS "sharedOn"
        FROM friend_recommendations WHERE space_id=$1 AND owner_id=$2 AND deleted_at IS NULL
        ORDER BY shared_on DESC, video_id DESC LIMIT 500`, ids);
    return res.status(200).json({ items });
  } catch (error) { return sendError(res, error); }
};
