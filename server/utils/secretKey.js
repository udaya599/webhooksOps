const placeholderValues = new Set([
  "change-me",
  "changeme",
  "default",
  "secret",
  "your-jwt-secret",
  "your-secret",
]);

function hasRepeatedPattern(bytes) {
  for (let period = 1; period <= Math.floor(bytes.length / 2); period += 1) {
    let repeats = true;
    for (let index = period; index < bytes.length; index += 1) {
      if (bytes[index] !== bytes[index % period]) {
        repeats = false;
        break;
      }
    }
    if (repeats) return true;
  }
  return false;
}

function hasSequentialPattern(bytes) {
  if (bytes.length < 2) return false;

  const ascending = bytes.every(
    (byte, index) =>
      index === 0 || byte === (bytes[index - 1] + 1) % 256
  );
  const descending = bytes.every(
    (byte, index) =>
      index === 0 || byte === (bytes[index - 1] + 255) % 256
  );

  return ascending || descending;
}

function shannonEntropy(bytes) {
  const counts = new Map();
  for (const byte of bytes) {
    counts.set(byte, (counts.get(byte) || 0) + 1);
  }

  return [...counts.values()].reduce((entropy, count) => {
    const probability = count / bytes.length;
    return entropy - probability * Math.log2(probability);
  }, 0);
}

function isStrongSecretKey(value, { exactBytes } = {}) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    placeholderValues.has(value.toLowerCase())
  ) {
    return false;
  }

  const decoded = Buffer.from(value, "base64");
  if (
    decoded.length < 32 ||
    (exactBytes !== undefined && decoded.length !== exactBytes) ||
    decoded.toString("base64") !== value ||
    new Set(decoded).size < 16 ||
    hasRepeatedPattern(decoded) ||
    hasSequentialPattern(decoded) ||
    shannonEntropy(decoded) < 4.2
  ) {
    return false;
  }

  return true;
}

module.exports = {
  isStrongSecretKey,
};
