const store = require('../shared-store');
const { requireDatabase, rows, one, dbError } = require('../db');
const { hashToken } = require('./share-links');
const { sendError, methodNotAllowed } = require('./_response');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const token = String(req.query.token || '');
    if (!token) throw dbError('共享链接无效', 404);
    const db = requireDatabase();
    const link = await one(db, `SELECT l.id,l.space_id,l.scope,l.trip_id,s.name FROM share_links l
      JOIN spaces s ON s.id=l.space_id WHERE l.token_hash=$1 AND l.revoked_at IS NULL`, [hashToken(token)]);
    if (!link) throw dbError('共享链接已失效或被撤销', 404);
    const space = { id: link.space_id, name: link.name };
    if (link.scope === 'trip' && link.trip_id) {
      const trip = await store.getTrip({ spaceId: link.space_id }, link.trip_id);
      await db.query('UPDATE share_links SET last_accessed_at=now() WHERE id=$1', [link.id]);
      return res.status(200).json({ type: 'trip', space, trip });
    }
    const locations = await rows(db, `SELECT id,name,address,category,reason,latitude,longitude,created_at FROM locations
      WHERE space_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 5000`, [link.space_id]);
    await db.query('UPDATE share_links SET last_accessed_at=now() WHERE id=$1', [link.id]);
    return res.status(200).json({ type: 'space', space, locations: locations.map(store.toCamel) });
  } catch (error) { return sendError(res, error); }
};
