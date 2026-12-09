const { normalizeRoadbook } = require('./roadbook');
const crypto = require('crypto');
const { buildLocationRecord } = require('./location-record');
const { isDuplicateLocation } = require('./location-duplicate');
const { requireDatabase, transaction, rows, one, dbError } = require('./db');
const { optimizeRoute } = require('./trip-route');

function toCamel(row = {}) {
  const tags = row.location_tags?.map((item) => item.tags).filter(Boolean) || row.tags || [];
  return {
    ...row,
    id: String(row.id),
    spaceId: row.space_id || row.spaceId,
    sourceId: row.source_id,
    sourceType: row.source_type,
    sourcePlatform: row.source_platform,
    sourceContent: row.source_content,
    matchType: row.match_type,
    poiType: row.poi_type,
    normalizedAddress: row.normalized_address,
    createdBy: row.created_by,
    createdByName: row.created_by_name,
    updatedBy: row.updated_by,
    deletedBy: row.deleted_by,
    deletedByName: row.deleted_by_name,
    ruleDecision: row.rule_decision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
    tags
  };
}

function toTripSummary(row = {}) {
  const days = Array.isArray(row.trip_days) ? row.trip_days : [];
  return {
    id: String(row.id),
    spaceId: row.space_id,
    name: row.name,
    description: row.description || '',
    ...(row.roadbook ? { roadbook: row.roadbook } : {}),
    startDate: row.start_date || row.startDate || null,
    status: row.status || 'draft',
    version: Number(row.version || 1),
    createdBy: row.created_by || row.createdBy,
    updatedBy: row.updated_by || row.updatedBy,
    createdAt: row.created_at || row.createdAt,
    updatedAt: row.updated_at || row.updatedAt,
    dayCount: Number(row.dayCount ?? row.day_count ?? days.length ?? 0),
    itemCount: Number(row.itemCount ?? row.item_count ?? days.reduce((sum, day) => sum + (day.trip_items?.length || 0), 0))
  };
}

function tripItemToClient(row = {}) {
  return {
    id: String(row.id),
    locationId: row.location_id || null,
    name: row.location_name || row.name || '地点',
    address: row.location_address || row.address || '',
    category: row.category || 'food',
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    startTime: row.start_time ? String(row.start_time).slice(0, 5) : '',
    endTime: row.end_time ? String(row.end_time).slice(0, 5) : '',
    note: row.note || '',
    sortOrder: Number(row.sort_order || 0)
  };
}

function tripDayToClient(row = {}, items = row.trip_items || []) {
  return {
    id: String(row.id),
    dayIndex: Number(row.day_index || 1),
    date: row.visit_date || null,
    title: row.title || '',
    items: [...items].sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0)).map(tripItemToClient)
  };
}

const ADDRESS_MAX = 240;
// 纯文本列：与客户端 camelCase 字段名一一对应（下划线列名由 key 推导）。
const TEXT_COLUMNS = {
  sourceId: 80, sourceType: 40, sourcePlatform: 40, sourceContent: 400,
  matchType: 40, poiType: 120, city: 40, district: 40
};
const toColumn = (field) => field.replace(/[A-Z]/g, (char) => `_${char.toLowerCase()}`);
const clip = (value, limit) => (value === undefined || value === null || value === '' ? null : String(value).slice(0, limit));

// locations 表列与客户端 camelCase 字段一一对应。city/district 是
// areAdministrativeAreasCompatible 判重规则的输入，必须落库，否则判重退化为只看 district。
function toDb(input, identity, existing = null) {
  const now = new Date().toISOString();
  const address = String(input.address || existing?.address || '').trim().slice(0, ADDRESS_MAX);
  const result = {
    space_id: identity.spaceId,
    name: String(input.name || existing?.name || '').trim().slice(0, 120),
    address,
    category: ['food', 'spot', 'cafe_bar'].includes(input.category) ? input.category : existing?.category || 'food',
    reason: String(input.reason ?? existing?.reason ?? '').trim().slice(0, 240),
    latitude: input.latitude === '' || input.latitude == null ? null : Number(input.latitude),
    longitude: input.longitude === '' || input.longitude == null ? null : Number(input.longitude),
    source_id: input.sourceId || existing?.sourceId || null,
    source_type: input.sourceType || existing?.sourceType || 'manual',
    source_platform: input.sourcePlatform || existing?.sourcePlatform || 'web',
    normalized_address: String(address).toLowerCase().replace(/\s+/g, ''),
    updated_by: identity.user.id,
    updated_at: now
  };
  for (const [field, limit] of Object.entries(TEXT_COLUMNS)) {
    const value = input[field] !== undefined ? input[field] : existing?.[field];
    result[toColumn(field)] = clip(value, limit);
  }
  // 以下两列类型特殊：confidence 是 double precision，rule_decision 是 jsonb。
  const confidence = input.confidence !== undefined ? input.confidence : existing?.confidence;
  result.confidence = confidence === null || confidence === undefined || confidence === '' ? null : Number(confidence);
  if (!Number.isFinite(result.confidence)) result.confidence = null;
  const decision = input.ruleDecision !== undefined ? input.ruleDecision : existing?.ruleDecision;
  result.rule_decision = decision === null || decision === undefined ? null : decision;
  if (!existing) {
    result.id = crypto.randomUUID();
    result.created_by = identity.user.id;
    result.created_at = now;
    result.version = 1;
  }
  return result;
}

function validateLocation(input) {
  // 小程序端创建地点不提供地址输入框（地址只在地图选点时自动带入），
  // 两端共用同一条写入链路后地址改为可选；名称仍是库里的 NOT NULL 硬约束。
  if (!String(input.name || '').trim()) {
    const error = new Error('名称不能为空'); error.status = 400; throw error;
  }
  const latitude = input.latitude === '' || input.latitude == null ? null : Number(input.latitude);
  const longitude = input.longitude === '' || input.longitude == null ? null : Number(input.longitude);
  if (latitude != null && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90)) {
    const error = new Error('纬度必须在 -90 到 90 之间'); error.status = 400; throw error;
  }
  if (longitude != null && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180)) {
    const error = new Error('经度必须在 -180 到 180 之间'); error.status = 400; throw error;
  }
}

async function addActivity(identity, action, targetName = '', summary = '', db = requireDatabase()) {
  await db.query(`INSERT INTO activity_logs (id,space_id,actor_id,actor_name,action,target_name,summary)
    VALUES ($1,$2,$3,$4,$5,$6,$7)`, [crypto.randomUUID(), identity.spaceId, identity.user.id, identity.user.name, action, targetName, summary]);
}

const LOCATION_FIELDS = `l.*, COALESCE((
  SELECT jsonb_agg(jsonb_build_object('id',t.id,'name',t.name) ORDER BY t.name)
  FROM location_tags lt JOIN tags t ON t.id=lt.tag_id
  WHERE lt.space_id=l.space_id AND lt.location_id=l.id
), '[]'::jsonb) AS tags`;
const LOCATION_TAGS = `SELECT ${LOCATION_FIELDS} FROM locations l`;

async function addLocationTags(identity, locationIds, tagIds, db = requireDatabase()) {
  const wanted = [...new Set(tagIds.map(String))];
  const ids = [...new Set(locationIds.map(String))];
  if (!wanted.length || !ids.length) return;
  const tags = await rows(db, 'SELECT id FROM tags WHERE space_id=$1 AND id=ANY($2::text[])', [identity.spaceId, wanted]);
  if (tags.length !== wanted.length) throw dbError('所选标签不在当前空间', 400);
  const places = await rows(db, 'SELECT id FROM locations WHERE space_id=$1 AND id=ANY($2::text[]) AND deleted_at IS NULL', [identity.spaceId, ids]);
  if (places.length !== ids.length) throw dbError('所选地点不在当前空间或已删除', 404);
  await db.query(`INSERT INTO location_tags (space_id,location_id,tag_id)
    SELECT $1,l.id,t.id FROM unnest($2::text[]) l(id) CROSS JOIN unnest($3::text[]) t(id)
    ON CONFLICT (location_id,tag_id) DO NOTHING`, [identity.spaceId, ids, wanted]);
}

async function syncTags(identity, db, locationId, tagIds) {
  if (!Array.isArray(tagIds)) return;
  await db.query('DELETE FROM location_tags WHERE space_id=$1 AND location_id=$2', [identity.spaceId, locationId]);
  await addLocationTags(identity, [locationId], tagIds, db);
}

const MEMBER_LIST = `SELECT p.id, p.name, p.username, m.role, m.created_at AS "createdAt"
  FROM space_members m JOIN profiles p ON p.id=m.user_id WHERE m.space_id=$1`;

async function listMembers(identity, db = requireDatabase()) {
  const members = await rows(db, MEMBER_LIST + ' ORDER BY m.created_at', [identity.spaceId]);
  if (identity.channel !== 'wechat') return members;
  return members.map(({ username, ...member }) => member);
}

async function listActiveLocations(identity, db = requireDatabase()) {
  const records = await rows(db, LOCATION_TAGS + ' WHERE l.space_id=$1 AND l.deleted_at IS NULL ORDER BY l.created_at DESC,l.id LIMIT 5000', [identity.spaceId]);
  return records.map(toCamel);
}

// Count and page share one statement snapshot. Only hydrate tags on returned rows.
async function listRecentLocationPage(identity, page, pageSize) {
  const offset = Math.min((page - 1) * pageSize, 5000);
  const limit = Math.min(pageSize, 5000 - offset);
  // Apply OFFSET to places before running the per-location tag aggregate.
  const records = await rows(requireDatabase(), `SELECT counts.total, page.*
    FROM (SELECT count(*)::int AS total FROM (
      SELECT 1 FROM locations WHERE space_id=$1 AND deleted_at IS NULL LIMIT 5000
    ) active) counts
    LEFT JOIN (
      SELECT ${LOCATION_FIELDS} FROM (
        SELECT * FROM locations WHERE space_id=$1 AND deleted_at IS NULL
        ORDER BY created_at DESC,id LIMIT $2 OFFSET $3
      ) l
    ) page ON true ORDER BY page.created_at DESC,page.id`, [identity.spaceId, limit, offset]);
  const items = records.filter((row) => row.id != null).map(({ total, ...row }) => toCamel(row));
  return { items, page, pageSize, total: records[0].total };
}

// Limit before filtering, as the clients search the most recent 5,000 active places.
// Values are always bound parameters; only fixed column names enter the SQL.
function filteredLocationQuery(spaceId, filters, keyword, foldInNode) {
  const values = [spaceId];
  function bind(value) {
    values.push(value);
    return '$' + values.length;
  }
  const conditions = [];
  for (const [key, column] of [['category', 'category'], ['member', 'created_by'], ['source', 'source_type']]) {
    const value = filters[key];
    if (value && value !== 'all') conditions.push(typeof value === 'string' ? 'r.' + column + '=' + bind(value) : 'FALSE');
  }
  if (filters.tag && filters.tag !== 'all') {
    conditions.push(typeof filters.tag === 'string'
      ? 'r.id IN (SELECT location_id FROM location_tags WHERE space_id=$1 AND tag_id=' + bind(filters.tag) + ')'
      : 'FALSE');
  }
  if (filters.geocoded === 'yes') conditions.push('r.latitude IS NOT NULL AND r.longitude IS NOT NULL');
  if (filters.geocoded === 'no') conditions.push('(r.latitude IS NULL OR r.longitude IS NULL)');

  // For a selected tag, intersect its IDs with the bounded window before
  // reading searchable fields. Rare tags do not need thousands of place texts.
  const tagged = filters.tag && filters.tag !== 'all';
  const columns = 'id,name,address,reason,created_at,updated_at,category,created_by,source_type,latitude,longitude';
  const source = tagged ? 'locations r JOIN recent ON recent.id=r.id' : 'recent r';
  let sql = `WITH recent AS (
    SELECT ${tagged ? 'id' : columns} FROM locations WHERE space_id=$1 AND deleted_at IS NULL
    ORDER BY created_at DESC,id LIMIT 5000
  ), candidates AS (SELECT r.id,r.name,r.address,r.reason,r.created_at,r.updated_at FROM ${source}
    ${conditions.length ? 'WHERE ' + conditions.join(' AND ') : ''})`;
  let projection = 'c.id,c.name,c.created_at,c.updated_at';
  let from = ' FROM candidates c';
  if (keyword) {
    // The original search uses a literal substring over space-separated fields,
    // including tag names in display order. A phrase can span field/tag boundaries.
    const fields = "concat(c.name,' ',c.address,' ',c.reason)";
    const tagText = "coalesce(nullif(t.name,''),'[object Object]')";
    const term = foldInNode ? null : bind(keyword);
    // Lowercasing cannot produce or change Han characters. Most local place
    // queries can therefore use literal search directly, even without ICU.
    const hanOnly = /^\p{Script=Han}+$/u.test(keyword);
    const contains = expr => hanOnly ? `strpos((${expr}) COLLATE "C", ${term}) > 0`
      : `strpos(lower((${expr}) COLLATE pg_catalog."und-x-icu") COLLATE "C", ${term}) > 0`;
    if (!foldInNode && !keyword.includes(' ')) {
      // A single token can match a tag in one indexed relation lookup, without
      // constructing every location's tag list.
      from += ` WHERE ${contains(fields)} OR c.id IN (SELECT lt.location_id FROM tags t
        JOIN location_tags lt ON lt.tag_id=t.id AND lt.space_id=t.space_id
        WHERE t.space_id=$1 AND ${contains(tagText)})`;
    } else {
      sql += `, tag_words AS (SELECT lt.location_id, string_agg(${tagText},' ' ORDER BY t.name) AS words
        FROM candidates c JOIN location_tags lt ON lt.location_id=c.id AND lt.space_id=$1
        JOIN tags t ON t.id=lt.tag_id GROUP BY lt.location_id)`;
      from += ' LEFT JOIN tag_words w ON w.location_id=c.id';
      const fullText = `concat_ws(' ',${fields},w.words)`;
      if (foldInNode) projection += ', ' + fullText + ' AS words';
      else from += ' WHERE ' + contains(fullText);
    }
  }
  sql += `, matched AS (SELECT ${projection}${from})`;
  return { sql, values };
}

async function listLocationPage(identity, filters) {
  const page = Math.max(1, Number(filters.page) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(filters.pageSize) || 50));
  const keyword = String(filters.q || '').trim().toLowerCase();
  const hasFilter = ['category','member','source','tag'].some(key => filters[key] && filters[key] !== 'all');
  if (!keyword && !hasFilter && !['yes','no'].includes(filters.geocoded) && (!filters.sort || filters.sort === 'created')
    && Number.isSafeInteger(page) && Number.isInteger(pageSize)) return listRecentLocationPage(identity, page, pageSize);
  if ([keyword, filters.category, filters.member, filters.source, filters.tag].some(value => typeof value === 'string' && value.includes('\0'))) {
    return { items: [], total: 0, page, pageSize };
  }
  const start = Math.min(5000, Math.trunc((page - 1) * pageSize));
  const end = Math.min(5000, Math.trunc(page * pageSize));
  const order = (filters.sort === 'updated' ? "date_trunc('milliseconds',updated_at) DESC, " : '') + 'created_at DESC,id';
  async function read(foldInNode) {
    const { sql, values } = filteredLocationQuery(identity.spaceId, filters, keyword, foldInNode);
    if (filters.sort === 'name' || foldInNode) {
      // Keep the client's Chinese collation and a consistent snapshot between
      // sorting lightweight keys and fetching the selected page.
      return transaction(async db => {
        await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        const fields = 'id,name' + (foldInNode ? ',words' : '');
        let keys = await rows(db, sql + ` SELECT ${fields} FROM matched ORDER BY ${order}`, values);
        if (foldInNode) keys = keys.filter(row => row.words.toLowerCase().includes(keyword));
        if (filters.sort === 'name') keys.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        const ids = keys.slice(start, end).map(row => row.id);
        const records = ids.length ? await rows(db, LOCATION_TAGS +
          ' WHERE l.space_id=$1 AND l.id=ANY($2::text[]) ORDER BY array_position($2::text[],l.id)', [identity.spaceId, ids]) : [];
        return { items: records.map(toCamel), total: keys.length, page, pageSize };
      });
    }
    const records = await rows(requireDatabase(), sql + `, page_ids AS (
      SELECT id,row_number() OVER (ORDER BY ${order}) AS position FROM matched ORDER BY ${order}
      LIMIT $${values.length + 1} OFFSET $${values.length + 2}
    ) SELECT counts.total, details.* FROM (SELECT count(*)::int AS total FROM matched) counts
      LEFT JOIN page_ids p ON true LEFT JOIN LATERAL (
        ${LOCATION_TAGS} WHERE l.id=p.id AND l.space_id=$1
      ) details ON true ORDER BY p.position`, [...values, end - start, start]);
    const items = records.filter(row => row.id != null).map(({ total, ...row }) => toCamel(row));
    return { items, total: records[0].total, page, pageSize };
  }
  try {
    return await read(false);
  } catch (error) {
    // PostgreSQL builds without ICU can still do exact Unicode substring search.
    if (!keyword || error.code !== '42704' || !String(error.message).includes('und-x-icu')) throw error;
    return read(true);
  }
}

function listImportCandidates(identity) {
  return rows(requireDatabase(), `SELECT id,name,address,reason,latitude,longitude,city,district,
    source_id AS "sourceId", normalized_address AS "normalizedAddress"
    FROM locations WHERE space_id=$1 AND deleted_at IS NULL
    ORDER BY created_at DESC,id LIMIT 5000`, [identity.spaceId]);
}

async function listTrips(identity, db = requireDatabase()) {
  const records = await rows(db, `SELECT t.*, (SELECT count(*) FROM trip_days d WHERE d.trip_id=t.id) AS day_count,
      (SELECT count(*) FROM trip_days d JOIN trip_items i ON i.day_id=d.id WHERE d.trip_id=t.id) AS item_count
      FROM trips t WHERE space_id=$1 AND deleted_at IS NULL ORDER BY updated_at DESC LIMIT 500`, [identity.spaceId]);
  return records.map(toTripSummary);
}

async function bootstrap(identity) {
  const db = requireDatabase();
  await purgeExpiredTrash(db, identity.spaceId);
  const params = [identity.spaceId];
  const [space, active, trash, tags, members, activity, shares, trips] = await Promise.all([
    one(db, 'SELECT id,name FROM spaces WHERE id=$1', params),
    listActiveLocations(identity, db),
    rows(db, LOCATION_TAGS + ' WHERE l.space_id=$1 AND l.deleted_at IS NOT NULL ORDER BY l.deleted_at DESC LIMIT 500', params),
    rows(db, 'SELECT * FROM tags WHERE space_id=$1 ORDER BY name', params),
    listMembers(identity, db),
    rows(db, 'SELECT * FROM activity_logs WHERE space_id=$1 ORDER BY created_at DESC LIMIT 300', params),
    rows(db, 'SELECT id,label,scope,trip_id,created_at,revoked_at,last_accessed_at FROM share_links WHERE space_id=$1 ORDER BY created_at DESC', params),
    listTrips(identity, db)
  ]);
  if (!space) throw dbError('未找到共享空间', 404);
  return {
    mode: 'postgres',
    currentUser: { ...identity.user, role: identity.role },
    space: { ...space, memberCount: members.length },
    members, tags,
    locations: active, trash: trash.map(toCamel), trips,
    activity: activity.map((item) => ({ id: item.id, actorId: item.actor_id, actorName: item.actor_name, action: item.action, targetName: item.target_name, summary: item.summary, createdAt: item.created_at })),
    shareLinks: shares.map((item) => ({ id: item.id, label: item.label, scope: item.scope, tripId: item.trip_id, createdAt: item.created_at, revokedAt: item.revoked_at, lastAccessedAt: item.last_accessed_at }))
  };
}

async function getLocation(db, spaceId, id) {
  return one(db, LOCATION_TAGS + ' WHERE l.space_id=$1 AND l.id=$2', [spaceId, id]);
}

async function createLocation(identity, input) {
  validateLocation(input);
  return transaction(async (db) => {
    // Serialize duplicate checking for concurrent creates in the same space.
    await db.query('SELECT id FROM spaces WHERE id=$1 FOR UPDATE', [identity.spaceId]);
    const existing = await rows(db, 'SELECT * FROM locations WHERE space_id=$1 AND deleted_at IS NULL', [identity.spaceId]);
    const duplicate = isDuplicateLocation(buildLocationRecord(input, { id: crypto.randomUUID() }), existing.map(toCamel));
    if (duplicate.isDuplicate) {
      const error = dbError('地点已存在', 409);
      error.existing = duplicate.existing;
      throw error;
    }
    const row = toDb(input, identity);
    await db.query('INSERT INTO locations SELECT * FROM jsonb_populate_record(NULL::locations,$1::jsonb)', [JSON.stringify(row)]);
    await syncTags(identity, db, row.id, input.tagIds);
    await addActivity(identity, 'location_created', row.name, '', db);
    return toCamel(await getLocation(db, identity.spaceId, row.id));
  });
}

async function updateLocation(identity, id, input) {
  return transaction(async (db) => {
    const current = await one(db, 'SELECT * FROM locations WHERE space_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE', [identity.spaceId, id]);
    if (!current) throw dbError('未找到该地点', 404);
    if (input.version != null && Number(input.version) !== current.version) {
      const error = dbError('地点已被其他成员修改', 409);
      error.latest = toCamel(await getLocation(db, identity.spaceId, id));
      throw error;
    }
    const existing = toCamel(current);
    const merged = { ...existing, ...input };
    validateLocation(merged);
    const patch = { ...toDb(merged, identity, existing), version: current.version + 1 };
    // Keys come only from toDb's column allowlist; client data goes in bound values.
    const fields = Object.keys(patch);
    const values = fields.map((key) => key === 'rule_decision' && patch[key] !== null ? JSON.stringify(patch[key]) : patch[key]);
    await db.query(`UPDATE locations SET ${fields.map((key, i) => `${key}=$${i + 3}`).join(',')}
      WHERE space_id=$1 AND id=$2`, [identity.spaceId, id, ...values]);
    await syncTags(identity, db, id, input.tagIds);
    await addActivity(identity, 'location_updated', patch.name, '', db);
    return toCamel(await getLocation(db, identity.spaceId, id));
  });
}

async function softDelete(identity, id) {
  return transaction(async (db) => {
    const row = await one(db, `UPDATE locations SET deleted_at=now(),deleted_by=$3,deleted_by_name=$4
      WHERE space_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING *`, [identity.spaceId, id, identity.user.id, identity.user.name]);
    if (!row) throw dbError('未找到该地点', 404);
    await addActivity(identity, 'location_deleted', row.name, '', db);
    return toCamel(row);
  });
}

async function restoreLocation(identity, id) {
  return transaction(async (db) => {
    const row = await one(db, `UPDATE locations SET deleted_at=NULL,deleted_by=NULL,deleted_by_name=NULL
      WHERE space_id=$1 AND id=$2 AND deleted_at IS NOT NULL RETURNING *`, [identity.spaceId, id]);
    if (!row) throw dbError('未找到回收站地点', 404);
    await addActivity(identity, 'location_restored', row.name, '', db);
    return toCamel(row);
  });
}

async function purgeLocation(identity, id) {
  const row = await one(requireDatabase(), 'DELETE FROM locations WHERE space_id=$1 AND id=$2 AND deleted_at IS NOT NULL RETURNING *', [identity.spaceId, id]);
  if (!row) throw dbError('未找到回收站地点', 404);
  return toCamel(row);
}

const TRASH_RETENTION_DAYS = 30;
const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

function trashCutoff(now = Date.now()) {
  return new Date(now - TRASH_RETENTION_MS).toISOString();
}

async function purgeExpiredTrash(db, spaceId) {
  const result = await db.query('DELETE FROM locations WHERE space_id=$1 AND deleted_at < $2', [spaceId, trashCutoff()]);
  return result.rowCount ?? result.affectedRows ?? 0;
}

function dateForDay(startDate, dayIndex) {
  if (!startDate) return null;
  const date = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCDate(date.getUTCDate() + dayIndex - 1);
  return date.toISOString().slice(0, 10);
}

function normalizeTripDate(value, fieldName) {
  if (value == null || value === '') return null;
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const error = new Error(`${fieldName}格式不正确`); error.status = 400; throw error;
  }
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    const error = new Error(`${fieldName}不是有效日期`); error.status = 400; throw error;
  }
  return text;
}

function normalizeTripTime(value, fieldName) {
  if (value == null || value === '') return '';
  const text = String(value);
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) {
    const error = new Error(`${fieldName}不是有效时间`); error.status = 400; throw error;
  }
  return text;
}

function normalizeTripInput(input = {}) {
  const name = String(input.name || '').trim().slice(0, 80);
  if (!name) { const error = new Error('行程名称不能为空'); error.status = 400; throw error; }
  const description = String(input.description || '').trim().slice(0, 240);
  const startDate = normalizeTripDate(input.startDate, '开始日期');
  if (!Array.isArray(input.days) || input.days.length < 1 || input.days.length > 30) {
    const error = new Error('行程天数必须为 1 到 30 天'); error.status = 400; throw error;
  }
  let itemCount = 0;
  const days = input.days.map((day, index) => ({
    id: day.id || crypto.randomUUID(),
    dayIndex: index + 1,
    date: normalizeTripDate(day.date, `第 ${index + 1} 天日期`) || dateForDay(startDate, index + 1),
    title: String(day.title || '').trim().slice(0, 80),
    items: (Array.isArray(day.items) ? day.items : []).map((item, itemIndex) => {
      itemCount += 1;
      return {
        id: item.id || crypto.randomUUID(),
        locationId: item.locationId || null,
        name: String(item.name || '地点').trim().slice(0, 120) || '地点',
        address: String(item.address || '').trim().slice(0, 240),
        category: ['food', 'spot', 'cafe_bar'].includes(item.category) ? item.category : 'food',
        latitude: item.latitude === '' || item.latitude == null ? null : Number(item.latitude),
        longitude: item.longitude === '' || item.longitude == null ? null : Number(item.longitude),
        startTime: normalizeTripTime(item.startTime, '开始时间'),
        endTime: normalizeTripTime(item.endTime, '结束时间'),
        note: String(item.note || '').trim().slice(0, 240),
        sortOrder: itemIndex
      };
    })
  }));
  if (itemCount > 200) { const error = new Error('单个行程最多包含 200 个地点'); error.status = 400; throw error; }
  return { name, description, startDate, days, itemCount, ...(input.roadbook !== undefined ? { roadbook: normalizeRoadbook(input.roadbook) } : {}) };
}

function summarizeTripChanges(latest = {}, input = {}) {
  const changedFields = [];
  if (String(input.name || '') !== String(latest.name || '')) changedFields.push('名称');
  if (String(input.description || '') !== String(latest.description || '')) changedFields.push('说明');
  if (String(input.startDate || '') !== String(latest.startDate || '')) changedFields.push('开始日期');
  if (input.roadbook !== undefined && JSON.stringify(input.roadbook) !== JSON.stringify(latest.roadbook)) changedFields.push('路书信息');
  if (JSON.stringify(input.days || []) !== JSON.stringify(latest.days || [])) changedFields.push('每日安排');
  return {
    localVersion: Number(input.version || 0),
    latestVersion: Number(latest.version || 0),
    changedFields,
    dayCount: Array.isArray(input.days) ? input.days.length : 0,
    itemCount: Array.isArray(input.days) ? input.days.reduce((sum, day) => sum + (day.items?.length || 0), 0) : 0
  };
}

async function getTrip(identity, id, db = requireDatabase()) {
  const trip = await one(db, 'SELECT * FROM trips WHERE space_id=$1 AND id=$2 AND deleted_at IS NULL', [identity.spaceId, id]);
  if (!trip) throw dbError('未找到该行程', 404);
  const days = await rows(db, 'SELECT * FROM trip_days WHERE trip_id=$1 ORDER BY day_index', [id]);
  const items = days.length ? await rows(db, 'SELECT * FROM trip_items WHERE day_id=ANY($1::text[]) ORDER BY sort_order', [days.map((day) => day.id)]) : [];
  const itemsByDay = new Map();
  items.forEach((item) => {
    if (!itemsByDay.has(item.day_id)) itemsByDay.set(item.day_id, []);
    itemsByDay.get(item.day_id).push(item);
  });
  return { ...toTripSummary({ ...trip, day_count: days.length, item_count: items.length }), days: days.map((day) => tripDayToClient(day, itemsByDay.get(day.id) || [])) };
}

async function saveTrip(identity, id, input, activityAction = id ? 'trip_updated' : 'trip_created') {
  const plan = normalizeTripInput(input);
  return transaction(async (db) => {
    const tripId = id || crypto.randomUUID();
    if (id) {
      const current = await one(db, 'SELECT version FROM trips WHERE id=$1 AND space_id=$2 AND deleted_at IS NULL FOR UPDATE', [id, identity.spaceId]);
      if (!current) throw dbError('未找到该行程', 404);
      if (Number(input.version || 0) !== current.version) {
        const error = dbError('行程已被其他成员修改', 409);
        error.latest = await getTrip(identity, id, db);
        error.localSummary = summarizeTripChanges(error.latest, input);
        throw error;
      }
      await db.query(`UPDATE trips SET name=$3,description=$4,start_date=$5,updated_by=$6,updated_at=now(),
        version=version+1,roadbook=CASE WHEN $7 THEN $8::jsonb ELSE roadbook END WHERE id=$1 AND space_id=$2`,
      [id, identity.spaceId, plan.name, plan.description, plan.startDate, identity.user.id,
        plan.roadbook !== undefined, plan.roadbook ? JSON.stringify(plan.roadbook) : null]);
      await db.query('DELETE FROM trip_days WHERE trip_id=$1', [id]);
    } else {
      await db.query(`INSERT INTO trips (id,space_id,name,description,start_date,created_by,updated_by,roadbook)
        VALUES ($1,$2,$3,$4,$5,$6,$6,$7::jsonb)`, [tripId, identity.spaceId, plan.name, plan.description,
        plan.startDate, identity.user.id, plan.roadbook ? JSON.stringify(plan.roadbook) : null]);
    }
    const days = plan.days.map((day) => ({ id: crypto.randomUUID(), trip_id: tripId, day_index: day.dayIndex, visit_date: day.date, title: day.title }));
    const items = plan.days.flatMap((day, index) => day.items.map((item) => ({
      id: crypto.randomUUID(), day_id: days[index].id, location_id: item.locationId, sort_order: item.sortOrder,
      start_time: item.startTime, end_time: item.endTime, note: item.note, location_name: item.name, location_address: item.address,
      category: item.category, latitude: item.latitude, longitude: item.longitude
    })));
    await db.query('INSERT INTO trip_days SELECT * FROM jsonb_populate_recordset(NULL::trip_days,$1::jsonb)', [JSON.stringify(days)]);
    if (items.length) await db.query(`INSERT INTO trip_items
      SELECT i.id,i.day_id,l.id,i.sort_order,i.start_time,i.end_time,i.note,i.location_name,i.location_address,i.category,i.latitude,i.longitude
      FROM jsonb_populate_recordset(NULL::trip_items,$1::jsonb) i
      LEFT JOIN locations l ON l.id=i.location_id AND l.space_id=$2`, [JSON.stringify(items), identity.spaceId]);
    await addActivity(identity, activityAction, plan.name, '', db);
    return getTrip(identity, tripId, db);
  });
}

async function optimizeTrip(identity, id, input = {}) {
  const trip = await getTrip(identity, id);
  if (Number(input.version) !== Number(trip.version)) {
    const error = new Error('行程已被其他成员修改');
    error.status = 409;
    error.latest = trip;
    error.localSummary = { localVersion: Number(input.version || 0), latestVersion: trip.version, changedFields: ['路线优化'], dayCount: trip.days.length, itemCount: trip.days.reduce((sum, day) => sum + day.items.length, 0) };
    throw error;
  }
  const targetDay = Number(input.dayIndex || 0);
  const reports = [];
  const days = trip.days.map((day) => {
    if (targetDay && day.dayIndex !== targetDay) return day;
    const optimized = optimizeRoute(day.items);
    reports.push({ dayIndex: day.dayIndex, beforeKm: optimized.beforeKm, afterKm: optimized.afterKm, skipped: optimized.skipped, improved: optimized.improved });
    return { ...day, items: optimized.items.map((item, index) => ({ ...item, sortOrder: index })) };
  });
  const saved = await saveTrip(identity, id, { ...trip, days }, 'trip_optimized');
  return { ...saved, optimization: reports };
}

async function deleteTrip(identity, id) {
  return transaction(async (db) => {
    const result = await one(db, `UPDATE trips SET deleted_at=now(),updated_at=now(),updated_by=$3,version=version+1
      WHERE id=$1 AND space_id=$2 AND deleted_at IS NULL RETURNING *`, [id, identity.spaceId, identity.user.id]);
    if (!result) throw dbError('未找到该行程', 404);
    await addActivity(identity, 'trip_deleted', result.name, '', db);
    return toTripSummary(result);
  });
}

module.exports = {
  bootstrap, listActiveLocations, listLocationPage, listRecentLocationPage, listImportCandidates, listTrips, createLocation, updateLocation, softDelete, restoreLocation, purgeLocation,
  getTrip, saveTrip, optimizeTrip, deleteTrip,
  addActivity, addLocationTags, listMembers, toCamel, toTripSummary, toDb, validateLocation, normalizeTripInput, summarizeTripChanges,
  TRASH_RETENTION_DAYS, trashCutoff, purgeExpiredTrash
};
