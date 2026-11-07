const crypto = require('node:crypto');
const { getRequestIdentity, requireAdmin } = require('../server-session');
const { requireDatabase, transaction, one, rows, dbError } = require('../db');
const { listMembers, purgeLocation } = require('../shared-store');
const { sendError } = require('./_response');

function commentFromRow(row) {
  return { id: row.id, locationId: row.location_id, authorId: row.owner_id,
    authorName: row.author_name, content: row.content, createdAt: row.created_at };
}

async function updateMember(identity, input) {
  const target = String(input.memberId || identity.user.id);
  const other = target !== identity.user.id;
  if (other) requireAdmin(identity);
  return transaction(async (db) => {
    const member = await one(db, 'SELECT role FROM space_members WHERE space_id=$1 AND user_id=$2 FOR UPDATE', [identity.spaceId, target]);
    if (!member) throw dbError('未找到该成员', 404);
    const name = String(input.name || '').trim().slice(0, 40) || '空间成员';
    const role = other && ['admin', 'member'].includes(input.role) ? input.role : member.role;
    await db.query('UPDATE profiles SET name=$1 WHERE id=$2', [name, target]);
    if (role !== member.role) await db.query('UPDATE space_members SET role=$1 WHERE space_id=$2 AND user_id=$3', [role, identity.spaceId, target]);
    return { id: target, name, role: other ? role : identity.role };
  });
}

async function listComments(db, identity, locationId) {
  const comments = await rows(db, `SELECT c.*, count(l.comment_id)::int AS count,
    COALESCE(bool_or(l.owner_id=$3),false) AS liked
    FROM location_comments c JOIN locations p ON p.id=c.location_id AND p.deleted_at IS NULL
    LEFT JOIN comment_likes l ON l.comment_id=c.id
    WHERE c.space_id=$1 AND c.location_id=$2 GROUP BY c.id ORDER BY c.created_at LIMIT 500`,
  [identity.spaceId, locationId, identity.user.id]);
  return { comments: comments.map(commentFromRow), likes: Object.fromEntries(comments.map((row) => [row.id, { count: row.count, likedByMe: row.liked }])) };
}

async function summarizeLikes(db, identity, ids) {
  const matches = await rows(db, `SELECT c.id, count(l.comment_id)::int AS count, COALESCE(bool_or(l.owner_id=$3),false) AS liked
    FROM location_comments c JOIN locations p ON p.id=c.location_id AND p.deleted_at IS NULL
    LEFT JOIN comment_likes l ON l.comment_id=c.id
    WHERE c.space_id=$1 AND c.id=ANY($2::text[]) GROUP BY c.id`, [identity.spaceId, ids, identity.user.id]);
  return { likes: Object.fromEntries(matches.map((row) => [row.id, { count: row.count, likedByMe: row.liked }])) };
}

module.exports = async function handler(req, res) {
  try {
    const { action, id, locationId } = req.query || {};
    const verb = req.method + ' ' + action;
    if (String(action || '').startsWith('image')) throw dbError('点评只支持文字', 410);
    const identity = await getRequestIdentity(req);
    const db = requireDatabase();
    const { spaceId, user } = identity;
    const input = req.body || {};
    let result;
    switch (verb) {
      case 'GET identity': {
        const space = await one(db, 'SELECT id,name FROM spaces WHERE id=$1', [spaceId]);
        result = { uid: user.id, space, member: { id: user.id, name: user.name, role: identity.role }, needsProfile: false };
        break;
      }
      case 'GET members': result = await listMembers(identity); break;
      case 'PUT member': result = await updateMember(identity, input); break;
      case 'DELETE member': {
        requireAdmin(identity);
        if (id === user.id) throw dbError('不能移除自己', 400);
        result = await one(db, 'DELETE FROM space_members WHERE space_id=$1 AND user_id=$2 RETURNING user_id AS id', [spaceId, id]);
        if (!result) throw dbError('未找到该成员', 404);
        break;
      }
      case 'POST purge': requireAdmin(identity); result = await purgeLocation(identity, input.id); break;
      case 'GET comments': result = await listComments(db, identity, locationId); break;
      case 'POST likes': {
        const ids = Array.isArray(input.commentIds) ? input.commentIds.filter((value) => typeof value === 'string').slice(0, 500) : [];
        result = await summarizeLikes(db, identity, ids);
        break;
      }
      case 'POST comment': {
        const content = String(input.content || '').trim().slice(0, 240);
        if (!content) throw dbError('点评内容不能为空', 400);
        const row = await one(db, `INSERT INTO location_comments (id,space_id,location_id,owner_id,author_name,content)
          SELECT $1,space_id,id,$2,$3,$4 FROM locations WHERE space_id=$5 AND id=$6 AND deleted_at IS NULL RETURNING *`,
        [crypto.randomUUID(), user.id, user.name, content, spaceId, input.locationId]);
        if (!row) throw dbError('未找到该地点', 404);
        result = commentFromRow(row);
        break;
      }
      case 'DELETE comment': {
        const row = await one(db, 'DELETE FROM location_comments WHERE space_id=$1 AND id=$2 AND owner_id=$3 RETURNING *',
          [spaceId, id, user.id]);
        if (!row) throw dbError('未找到本人点评', 404);
        result = commentFromRow(row);
        break;
      }
      case 'POST like': {
        const comment = await one(db, `SELECT c.id FROM location_comments c JOIN locations p ON p.id=c.location_id
          WHERE c.space_id=$1 AND c.id=$2 AND p.deleted_at IS NULL`, [spaceId, input.commentId]);
        if (!comment) throw dbError('未找到该点评', 404);
        const liked = input.liked === true;
        if (liked) await db.query('INSERT INTO comment_likes (comment_id,owner_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [comment.id, user.id]);
        else await db.query('DELETE FROM comment_likes WHERE comment_id=$1 AND owner_id=$2', [comment.id, user.id]);
        result = { commentId: comment.id, liked };
        break;
      }
      default: throw dbError('不支持的操作', 400);
    }
    return res.status(200).json(result);
  } catch (error) {
    return sendError(res, error);
  }
};
