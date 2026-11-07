// The MCP gateway authenticates clients and enforces its read/write scopes.
// This adapter is only reachable on its group-restricted Unix socket.
const CATEGORIES = new Set(['food', 'cafe_bar', 'spot']);
const FIELDS = { name: 120, address: 240, reason: 240 };

function locationInput(args, creating, fail) {
  const out = {};
  for (const [key, max] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(args, key)) continue;
    if (typeof args[key] !== 'string' || args[key].trim().length > max) {
      throw fail(`${key} 必须是长度不超过 ${max} 的文本`, 400);
    }
    out[key] = args[key].trim();
  }
  for (const key of ['name', 'address']) {
    if ((creating || Object.hasOwn(out, key)) && !out[key]) throw fail(`${key} 不能为空`, 400);
  }
  if (Object.hasOwn(args, 'category')) {
    if (!CATEGORIES.has(args.category)) throw fail('category 仅支持 food、cafe_bar、spot', 400);
    out.category = args.category;
  }
  for (const [key, bound] of [['latitude', 90], ['longitude', 180]]) {
    if (!Object.hasOwn(args, key)) continue;
    const value = args[key];
    if (value !== null && (!Number.isFinite(value) || Math.abs(value) > bound)) {
      throw fail(`${key} 超出范围`, 400);
    }
    out[key] = value;
  }
  if (!Object.keys(out).length) throw fail('没有可更新的地点字段', 400);
  return creating ? { ...out, sourceType: 'manual', sourcePlatform: 'mcp' } : out;
}

function createMapTools(dbModule, store) {
  const { requireDatabase, rows, one, dbError } = dbModule;
  const text = (value, field, fallback = '') => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || value.length > 500) throw dbError(`${field} 参数无效`, 400);
    return value.trim();
  };
  const limit = (value) => {
    if (value === undefined) return 20;
    if (!Number.isInteger(value)) throw dbError('limit 必须是整数', 400);
    return Math.max(1, Math.min(value, 50));
  };
  const requiredId = (args) => {
    const id = text(args.id, 'id');
    if (!id) throw dbError('id 必填', 400);
    return id;
  };
  const requireRow = (row, message) => {
    if (!row) throw dbError(message, 404);
    return row;
  };

  // Preserve the old MCP's write attribution to a space admin; never accept an
  // actor from tool arguments. Store mutations also scope by the resolved space.
  async function identity(db, spaceId) {
    const admin = await one(db, `SELECT m.user_id AS id,p.name FROM space_members m
      JOIN profiles p ON p.id=m.user_id WHERE m.space_id=$1 AND m.role='admin'
      ORDER BY m.created_at,m.user_id LIMIT 1`, [spaceId]);
    if (!admin) throw dbError('空间没有管理员，无法确定写入归属', 403);
    return { spaceId, role: 'admin', channel: 'mcp', user: admin };
  }

  return async function dispatch(name, args = {}) {
    if (!args || Array.isArray(args) || typeof args !== 'object') throw dbError('arguments 必须是对象', 400);
    const db = requireDatabase();
    const spaceId = text(args.space_id, 'space_id') || null;
    switch (name) {
      case 'list_spaces':
        return { spaces: await rows(db, 'SELECT id,name,created_at FROM spaces ORDER BY created_at,id') };
      case 'stats': {
        const [counts, categories] = await Promise.all([
          one(db, `SELECT (SELECT count(*)::int FROM locations) AS locations_total,
            (SELECT count(*)::int FROM locations WHERE deleted_at IS NULL) AS locations_active,
            (SELECT count(*)::int FROM trips) AS trips_total,(SELECT count(*)::int FROM tags) AS tags_total`),
          rows(db, "SELECT coalesce(nullif(category,''),'unknown') AS category,count(*)::int AS total FROM locations GROUP BY 1")
        ]);
        return { ...counts, locations_by_category: Object.fromEntries(categories.map(({ category, total }) => [category, total])),
          note: '数据取自 RongMap 火山云 PostgreSQL；地点总数包含回收站' };
      }
      case 'search_locations': {
        const q = text(args.q, 'q');
        const pattern = q ? '%' + q.replace(/[\\%_]/g, '\\$&') + '%' : null;
        const results = await rows(db, `SELECT * FROM locations WHERE
          ($1::text IS NULL OR name ILIKE $1) AND ($2::text IS NULL OR category=$2)
          AND ($3::text IS NULL OR space_id=$3) AND ($4::boolean OR deleted_at IS NULL)
          ORDER BY created_at DESC,id LIMIT $5`,
        [pattern, text(args.category, 'category') || null, spaceId, args.include_deleted === true, limit(args.limit)]);
        return { query: q || null, count: results.length, results };
      }
      case 'get_location': {
        const place = requireRow(await one(db, 'SELECT * FROM locations WHERE id=$1', [requiredId(args)]), '未找到地点');
        const tags = await rows(db, `SELECT t.id,t.name FROM location_tags lt
          JOIN tags t ON (t.id,t.space_id)=(lt.tag_id,lt.space_id)
          WHERE lt.location_id=$1 AND lt.space_id=$2 ORDER BY t.name,t.id`, [place.id, place.space_id]);
        return { ...place, tags };
      }
      case 'list_trips':
        return { trips: await rows(db, `SELECT * FROM trips WHERE ($1::text IS NULL OR space_id=$1)
          ORDER BY updated_at DESC,id LIMIT $2`, [spaceId, limit(args.limit)]) };
      case 'get_trip': {
        const trip = requireRow(await one(db, 'SELECT * FROM trips WHERE id=$1', [requiredId(args)]), '未找到行程');
        const [days, items] = await Promise.all([
          rows(db, 'SELECT * FROM trip_days WHERE trip_id=$1 ORDER BY day_index', [trip.id]),
          rows(db, `SELECT i.* FROM trip_items i JOIN trip_days d ON d.id=i.day_id
            WHERE d.trip_id=$1 ORDER BY i.sort_order,i.id`, [trip.id])
        ]);
        return { ...trip, days, items };
      }
      case 'list_tags':
        return { tags: await rows(db, 'SELECT * FROM tags WHERE ($1::text IS NULL OR space_id=$1) ORDER BY name,id', [spaceId]) };
      case 'recent_activity':
        return { activity: await rows(db, 'SELECT * FROM activity_logs ORDER BY created_at DESC,id LIMIT $1', [limit(args.limit)]) };
      case 'create_location': {
        const input = locationInput(args, true, dbError);
        const target = spaceId || requireRow(await one(db, 'SELECT id FROM spaces ORDER BY created_at,id LIMIT 1'), '没有共享空间').id;
        const { id, space_id, name, address, category, latitude, longitude, created_at } =
          await store.createLocation(await identity(db, target), input);
        return { ok: true, location: { id, space_id, name, address, category, latitude, longitude, created_at } };
      }
      case 'update_location':
      case 'delete_location': {
        const id = requiredId(args);
        const place = requireRow(await one(db, 'SELECT space_id FROM locations WHERE id=$1 AND deleted_at IS NULL', [id]), '地点不存在或已在回收站');
        const actor = await identity(db, place.space_id);
        if (name === 'delete_location') {
          const { deleted_at } = await store.softDelete(actor, id);
          return { ok: true, id, soft_deleted: true, deleted_at, note: '软删除，可在 RongMap 中恢复' };
        }
        const { name: label, address, category, latitude, longitude, updated_at } =
          await store.updateLocation(actor, id, locationInput(args, false, dbError));
        return { ok: true, location: { id, name: label, address, category, latitude, longitude, updated_at } };
      }
      default:
        throw dbError('未知地图工具', 404);
    }
  };
}

module.exports = { createMapTools };
