/**
 * 小程序数据访问层。
 *
 * 数据源已切到自有域名 https://map.lrwei91.cn/api/v2（火山云 Node 服务 + PostgreSQL），
 * 所有请求经 utils/http.js；空间归属、版本冲突、活动记录全部由服务端负责。
 * 本文件保持导出签名与返回结构不变，页面层无需改动。
 */
const http = require('./http');

const DEFAULT_SPACE_NAME = '亲友共享地图';
const ADDRESS_MAX = 240;
const NAME_MAX = 120;
const REASON_MAX = 240;
const COMMENT_MAX = 240;
const TRASH_RETENTION_DAYS = 30;

/** 兼容旧调用：现在错误由 http.js 直接抛出。 */
function unwrap(result) {
  if (!result || result.error) {
    const info = (result && result.error) || {};
    const error = new Error(info.message || '请求失败');
    error.status = info.status;
    error.code = info.code;
    throw error;
  }
  return result.data !== undefined ? result.data : result;
}

function clip(value, limit) {
  if (value === undefined || value === null || value === '') return null;
  return String(value).slice(0, limit);
}

function requireSpaceId(identity) {
  const spaceId = identity && identity.space ? identity.space.id : null;
  if (spaceId === null || spaceId === undefined || spaceId === '') {
    throw Object.assign(new Error('当前登录身份缺少空间信息，请重新登录'), { status: 401 });
  }
  return spaceId;
}

/** 同时兼容服务端 toCamel 的混合结构（snake + camel）与小程序适配层返回结构。 */
function pick(source, camel, snake) {
  const value = source[camel];
  return value !== undefined && value !== null ? value : source[snake];
}

/** 把 locations 行转成页面使用的 camelCase 结构。 */
function locationFromRow(row) {
  const source = row || {};
  const rawTags = Array.isArray(source.tags)
    ? source.tags
    : (source.location_tags || []).map(function (link) { return link.tags; });
  const tags = (rawTags || []).filter(Boolean).map(function (tag) {
    return { id: String(tag.id), name: tag.name || '' };
  });
  const latitude = pick(source, 'latitude', 'latitude');
  const longitude = pick(source, 'longitude', 'longitude');
  return {
    id: String(source.id),
    spaceId: pick(source, 'spaceId', 'space_id'),
    name: source.name,
    address: source.address || '',
    category: source.category,
    reason: source.reason || '',
    latitude: latitude == null ? null : Number(latitude),
    longitude: longitude == null ? null : Number(longitude),
    sourceId: pick(source, 'sourceId', 'source_id') || '',
    sourceType: pick(source, 'sourceType', 'source_type') || 'manual',
    sourcePlatform: pick(source, 'sourcePlatform', 'source_platform') || '',
    sourceContent: pick(source, 'sourceContent', 'source_content') || '',
    matchType: pick(source, 'matchType', 'match_type') || '',
    poiType: pick(source, 'poiType', 'poi_type') || '',
    normalizedAddress: pick(source, 'normalizedAddress', 'normalized_address') || '',
    city: pick(source, 'city', 'city') || '',
    district: pick(source, 'district', 'district') || '',
    confidence: source.confidence,
    ruleDecision: pick(source, 'ruleDecision', 'rule_decision'),
    version: Number(source.version || 1),
    createdBy: pick(source, 'createdBy', 'created_by'),
    createdByName: pick(source, 'createdByName', 'created_by_name'),
    updatedBy: pick(source, 'updatedBy', 'updated_by'),
    deletedAt: pick(source, 'deletedAt', 'deleted_at'),
    deletedByName: pick(source, 'deletedByName', 'deleted_by_name'),
    tags: tags,
    createdAt: pick(source, 'createdAt', 'created_at'),
    updatedAt: pick(source, 'updatedAt', 'updated_at')
  };
}

function memberFromRow(row) {
  const source = row || {};
  return {
    id: source.id || source.owner_id || source.user_id,
    name: source.name || '空间成员',
    role: source.role || 'member',
    createdAt: pick(source, 'createdAt', 'created_at')
  };
}

function commentFromRow(row) {
  const source = row || {};
  return {
    id: String(source.id),
    locationId: pick(source, 'locationId', 'location_id') == null
      ? '' : String(pick(source, 'locationId', 'location_id')),
    authorId: pick(source, 'authorId', 'owner_id'),
    authorName: pick(source, 'authorName', 'author_name') || '空间成员',
    content: source.content || '',
    createdAt: pick(source, 'createdAt', 'created_at')
  };
}

function validateLocation(input) {
  if (!String(input.name || '').trim()) {
    throw Object.assign(new Error('名称不能为空'), { status: 400 });
  }
  const latitude = input.latitude === '' || input.latitude == null ? null : Number(input.latitude);
  const longitude = input.longitude === '' || input.longitude == null ? null : Number(input.longitude);
  if (latitude != null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
    throw Object.assign(new Error('纬度必须在 -90 到 90 之间'), { status: 400 });
  }
  if (longitude != null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
    throw Object.assign(new Error('经度必须在 -180 到 180 之间'), { status: 400 });
  }
}

async function fetchBootstrap() {
  return http.get('bootstrap');
}

async function listMembers(spaceId) {
  const rows = await http.get('mp', { query: { action: 'members' } });
  return (rows || []).map(memberFromRow);
}

async function listTags(spaceId) {
  const data = await fetchBootstrap();
  return (data.tags || []).map(function (row) { return { id: String(row.id), name: row.name }; });
}

async function listLocations(spaceId) {
  const data = await fetchBootstrap();
  return (data.locations || []).map(locationFromRow);
}

async function listTrash(spaceId) {
  const data = await fetchBootstrap();
  return (data.trash || []).map(locationFromRow);
}

async function listActivity(spaceId) {
  const data = await fetchBootstrap();
  return (data.activity || []).map(function (row) {
    return {
      id: String(row.id),
      actorId: row.actorId || row.actor_id,
      actorName: row.actorName || row.actor_name || '空间成员',
      action: row.action,
      targetName: row.targetName || row.target_name || '',
      summary: row.summary || '',
      createdAt: row.createdAt || row.created_at
    };
  });
}

async function listComments(spaceId, locationId) {
  const result = await http.get('mp', {
    query: { action: 'comments', locationId: locationId }
  });
  return { comments: (result.comments || []).map(commentFromRow), likes: result.likes || {} };
}

// 服务端在 bootstrap 时惰性清理到期回收站，客户端不再单独发删除请求。
async function purgeExpiredTrash() { return 0; }

// 服务端写操作已记录 activity_logs，避免重复落库。
async function addActivity() { return; }

/** 一次 GET /api/v2/bootstrap 拿到空间、成员、标签、地点、回收站与动态。 */
async function bootstrap(identity) {
  const data = await fetchBootstrap();
  return {
    currentUser: {
      id: data.currentUser.id,
      name: data.currentUser.name,
      role: data.currentUser.role
    },
    space: { id: data.space.id, name: data.space.name || DEFAULT_SPACE_NAME },
    members: (data.members || []).map(memberFromRow),
    tags: (data.tags || []).map(function (row) { return { id: String(row.id), name: row.name }; }),
    locations: (data.locations || []).map(locationFromRow),
    trash: (data.trash || []).map(locationFromRow),
    activity: (data.activity || []).map(function (row) {
      return {
        id: String(row.id),
        actorId: row.actorId || row.actor_id,
        actorName: row.actorName || row.actor_name || '空间成员',
        action: row.action,
        targetName: row.targetName || row.target_name || '',
        summary: row.summary || '',
        createdAt: row.createdAt || row.created_at
      };
    })
  };
}

async function createLocation(identity, input) {
  requireSpaceId(identity);
  validateLocation(input);
  try {
    const created = await http.post('locations', input);
    return locationFromRow(created);
  } catch (error) {
    if (error.status === 409 && error.existing) error.existing = locationFromRow(error.existing);
    throw error;
  }
}

async function updateLocation(identity, id, input) {
  requireSpaceId(identity);
  validateLocation(input);
  try {
    const updated = await http.put('locations', input, { query: { id: id } });
    return locationFromRow(updated);
  } catch (error) {
    if (error.status === 409 && error.latest) error.latest = locationFromRow(error.latest);
    throw error;
  }
}

async function softDeleteLocation(identity, id) {
  const updated = await http.del('locations', { query: { id: id } });
  return locationFromRow(updated);
}

async function restoreLocation(identity, id) {
  const updated = await http.post('trash', { id: id });
  return locationFromRow(updated);
}

async function purgeLocation(identity, id) {
  const result = await http.post('mp', { id: id }, { query: { action: 'purge' } });
  return { id: String(result.id) };
}

async function createComment(identity, locationId, content) {
  requireSpaceId(identity);
  const trimmed = String(content || '').trim().slice(0, COMMENT_MAX);
  if (!trimmed) {
    throw Object.assign(new Error('点评内容不能为空'), { status: 400 });
  }
  if (locationId === null || locationId === undefined || locationId === '') {
    throw Object.assign(new Error('缺少地点信息，请重新打开详情'), { status: 400 });
  }
  const created = await http.post('mp',
    { locationId: String(locationId), content: trimmed },
    { query: { action: 'comment' } });
  return commentFromRow(created);
}

async function deleteComment(identity, id, authorId) {
  if (authorId && authorId !== identity.uid) {
    throw Object.assign(new Error('只能删除自己的点评'), { status: 403 });
  }
  const removed = await http.del('mp', { query: { action: 'comment', id: id } });
  return commentFromRow(removed);
}

async function listCommentLikes(spaceId, commentIds, uid) {
  const ids = (commentIds || []).map(String).filter(Boolean);
  const summary = {};
  ids.forEach(function (id) { summary[id] = { count: 0, likedByMe: false }; });
  if (!ids.length) return summary;
  const result = await http.post('mp', { commentIds: ids }, { query: { action: 'likes' } });
  return (result && result.likes) || summary;
}

async function toggleCommentLike(identity, commentId, liked) {
  requireSpaceId(identity);
  const id = String(commentId || '');
  if (!id) throw Object.assign(new Error('缺少点评信息'), { status: 400 });
  const result = await http.post('mp',
    { commentId: id, liked: Boolean(liked) },
    { query: { action: 'like' } });
  return { commentId: String(result.commentId), liked: Boolean(result.liked) };
}

async function createTag(identity, name) {
  const trimmed = String(name || '').trim().slice(0, 24);
  if (!trimmed) throw Object.assign(new Error('标签名称不能为空'), { status: 400 });
  const created = await http.post('tags', { name: trimmed });
  return { id: String(created.id), name: created.name };
}

async function deleteTag(identity, id) {
  await http.del('tags', { query: { id: id } });
  return { id: String(id), name: '' };
}

async function updateMember(identity, memberId, patch) {
  const payload = { memberId: memberId };
  if (patch.name !== undefined) payload.name = String(patch.name).trim().slice(0, 40) || '空间成员';
  if (patch.role !== undefined) payload.role = patch.role === 'admin' ? 'admin' : 'member';
  const updated = await http.put('mp', payload, { query: { action: 'member' } });
  return memberFromRow(updated);
}

async function removeMember(identity, memberId) {
  const removed = await http.del('mp', { query: { action: 'member', id: memberId } });
  return memberFromRow(removed);
}

async function bulkTag(identity, ids, tagId) {
  const result = await http.post('bulk', { ids: ids, action: 'tag', value: tagId });
  return (result && result.count) || (ids || []).length;
}

async function bulkTrash(identity, ids) {
  const result = await http.post('bulk', { ids: ids, action: 'trash' });
  return (result && result.count) || (ids || []).length;
}

module.exports = {
  unwrap,
  locationFromRow,
  memberFromRow,
  commentFromRow,
  validateLocation,
  bootstrap,
  listMembers,
  listTags,
  listLocations,
  listTrash,
  listActivity,
  listComments,
  listCommentLikes,
  createLocation,
  updateLocation,
  softDeleteLocation,
  restoreLocation,
  purgeLocation,
  createComment,
  deleteComment,
  toggleCommentLike,
  createTag,
  deleteTag,
  updateMember,
  removeMember,
  bulkTag,
  bulkTrash,
  DEFAULT_SPACE_NAME,
  COMMENT_MAX,
  ADDRESS_MAX,
  NAME_MAX,
  REASON_MAX,
  TRASH_RETENTION_DAYS
};
