const { normalizeText } = require('./location-record');
const { getDistanceInMeters, hasFiniteCoordinates } = require('./location-coordinates');

const STRICT_COORDINATE_DUPLICATE_DISTANCE_METERS = 20;
const ADDRESS_SUBSTRING_MIN_LENGTH = 8;

function areNamesExactlyEqual(leftName, rightName) {
  const left = normalizeText(leftName);
  const right = normalizeText(rightName);

  if (!left || !right) return false;
  return left === right;
}

function areAddressesCompatible(leftAddress, rightAddress) {
  const left = normalizeText(leftAddress);
  const right = normalizeText(rightAddress);

  if (!left || !right) return false;
  if (left === right) return true;

  return (
    left.length >= ADDRESS_SUBSTRING_MIN_LENGTH &&
    right.includes(left)
  ) || (
    right.length >= ADDRESS_SUBSTRING_MIN_LENGTH &&
    left.includes(right)
  );
}

function areAdministrativeAreasCompatible(leftLocation, rightLocation) {
  const leftCity = normalizeText(leftLocation && leftLocation.city);
  const rightCity = normalizeText(rightLocation && rightLocation.city);
  const leftDistrict = normalizeText(leftLocation && leftLocation.district);
  const rightDistrict = normalizeText(rightLocation && rightLocation.district);

  if (!leftDistrict || !rightDistrict) return false;
  if (leftCity && rightCity && leftCity !== rightCity) return false;

  return leftDistrict === rightDistrict;
}

function isDuplicateLocation(newLoc, existingLocations) {
  const newName = normalizeText(newLoc.name);
  const newAddress = normalizeText(newLoc.address);
  const newSourceId = normalizeText(newLoc.sourceId);

  for (const existing of existingLocations) {
    const existingName = normalizeText(existing.name);
    const existingSourceId = normalizeText(existing.sourceId);

    if (newSourceId && existingSourceId && newSourceId === existingSourceId) {
      return { isDuplicate: true, reason: 'source_id_match', existing };
    }

    if (!newName || newName !== existingName) continue;
    const existingAddress = normalizeText(existing.address || existing.normalizedAddress);
    if (newAddress && newAddress === existingAddress) {
      return { isDuplicate: true, reason: 'name_address_match', existing };
    }

    if (areAddressesCompatible(newAddress, existingAddress)) {
      return { isDuplicate: true, reason: 'name_address_compatible', existing };
    }

    if (hasFiniteCoordinates(newLoc) && hasFiniteCoordinates(existing)) {
      const distance = getDistanceInMeters(
        { latitude: newLoc.latitude, longitude: newLoc.longitude },
        { latitude: existing.latitude, longitude: existing.longitude }
      );

      if (
        distance !== null &&
        distance <= STRICT_COORDINATE_DUPLICATE_DISTANCE_METERS &&
        (
          areAddressesCompatible(newLoc.address, existing.address || existing.normalizedAddress) ||
          areAdministrativeAreasCompatible(newLoc, existing)
        )
      ) {
        return { isDuplicate: true, reason: 'coordinate_exact_name_match', existing, distance };
      }
    }
  }

  return { isDuplicate: false };
}

// Preserve the original row order when a name and a source ID match different rows.
function createDuplicateIndex(locations) {
  const records = [];
  const positions = new Map();
  const names = new Map();
  const sources = new Map();

  function changeKey(map, oldValue, newValue, position) {
    const oldKey = normalizeText(oldValue);
    const newKey = normalizeText(newValue);
    if (oldKey === newKey) return;
    if (oldKey) {
      const bucket = map.get(oldKey);
      bucket.delete(position);
      if (!bucket.size) map.delete(oldKey);
    }
    if (newKey) {
      if (!map.has(newKey)) map.set(newKey, new Set());
      map.get(newKey).add(position);
    }
  }

  function set(record) {
    const position = positions.get(record.id) ?? records.length;
    const previous = records[position];
    changeKey(names, previous?.name, record.name, position);
    changeKey(sources, previous?.sourceId, record.sourceId, position);
    records[position] = record;
    positions.set(record.id, position);
  }

  locations.forEach(set);
  return {
    set,
    find(record) {
      const candidates = new Set(names.get(normalizeText(record.name)));
      for (const pos of sources.get(normalizeText(record.sourceId)) || []) candidates.add(pos);
      const sorted = [...candidates].sort((a, b) => a - b);
      return isDuplicateLocation(record, sorted.map((pos) => records[pos]));
    }
  };
}

module.exports = {
  createDuplicateIndex,
  areAdministrativeAreasCompatible,
  areAddressesCompatible,
  areNamesExactlyEqual,
  isDuplicateLocation
};
