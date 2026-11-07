const http = require('./http');

function discoverRestaurants(bounds) {
  return http.post('discovery', { bounds: bounds });
}

/** 候选 → 收藏地点的载荷：字段与 api.createLocation 的输入对齐。 */
function restaurantToLocation(item) {
  return {
    name: item.name,
    address: item.address,
    category: item.category,
    latitude: item.latitude,
    longitude: item.longitude,
    sourceId: item.sourceId,
    sourceType: 'manual',
    sourcePlatform: 'amap',
    matchType: 'manual_search',
    poiType: item.poiType,
    city: item.city,
    district: item.district,
    tags: [],
    reason: ''
  };
}

/** fetchedAt → 'HH:MM'（wxml 拿不到 toLocaleTimeString）。 */
function formatFetchedAt(iso) {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return hours + ':' + minutes;
}

module.exports = {
  discoverRestaurants,
  restaurantToLocation,
  formatFetchedAt
};
