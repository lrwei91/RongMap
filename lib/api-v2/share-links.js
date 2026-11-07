const crypto = require('node:crypto');
const { getRequestIdentity, requireAdmin } = require('../server-session');
const { transaction, one, dbError } = require('../db');
const store = require('../shared-store');
const { sendError, methodNotAllowed } = require('./_response');

function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }

module.exports = async function handler(req, res) {
  try {
    const identity = await getRequestIdentity(req);
    requireAdmin(identity);
    if (req.method === 'POST') {
      const scope = req.body?.scope === 'trip' ? 'trip' : 'space';
      const tripId = scope === 'trip' ? String(req.body?.tripId || '') : null;
      if (scope === 'trip' && !tripId) throw dbError('缺少行程编号', 400);
      const link = await transaction(async (db) => {
        const trip = tripId ? await store.getTrip(identity, tripId, db) : null;
        const token = crypto.randomBytes(24).toString('base64url');
        const result = { id: crypto.randomUUID(), label: String(req.body?.label || trip?.name || '亲友共享地图').trim().slice(0, 80),
          scope, tripId, createdAt: new Date().toISOString(), token };
        await db.query(`INSERT INTO share_links (id,space_id,label,token_hash,scope,trip_id,created_by,created_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [result.id, identity.spaceId, result.label, hashToken(token),
          scope, tripId, identity.user.id, result.createdAt]);
        await store.addActivity(identity, scope === 'trip' ? 'trip_share_created' : 'share_created', result.label, '', db);
        return result;
      });
      return res.status(201).json(link);
    }
    if (req.method === 'DELETE') {
      await transaction(async (db) => {
        const link = await one(db, 'UPDATE share_links SET revoked_at=now() WHERE id=$1 AND space_id=$2 RETURNING scope',
          [req.query.id, identity.spaceId]);
        if (!link) throw dbError('共享链接不存在', 404);
        await store.addActivity(identity, link.scope === 'trip' ? 'trip_share_revoked' : 'share_revoked', '只读链接', '', db);
      });
      return res.status(200).json({ success: true });
    }
    return methodNotAllowed(res, ['POST', 'DELETE']);
  } catch (error) { return sendError(res, error); }
};

module.exports.hashToken = hashToken;
