// Only the numeric IPv4 rendering operation used by the pinned tracker version.
export default Object.freeze({ toString(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) throw new TypeError("Expected an unsigned IPv4 integer");
  return [value >>> 24, value >>> 16 & 255, value >>> 8 & 255, value & 255].join(".");
} });
