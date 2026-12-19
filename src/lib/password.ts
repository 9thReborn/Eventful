import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/**
 * Password hashing with Node's built-in scrypt, so no bcrypt dependency.
 * Why: bcrypt is a native add-on (compiled C++), which ties node_modules to one Node version
 * and one OS. scrypt is a memory-hard key-derivation function built into Node, as strong as
 * bcrypt for this purpose, with nothing to install or rebuild.
 *
 * Stored format: "scrypt$<salt hex>$<hash hex>". The prefix leaves room to switch algorithms
 * later and still recognise old hashes.
 */
const KEY_LENGTH = 64;

// Node's scrypt uses callbacks. Wrapping it by hand (instead of util.promisify) keeps the
// return type exactly Promise<Buffer>.
function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  // Destructuring an array: with noUncheckedIndexedAccess each part is `string | undefined`,
  // so the compiler makes us handle a malformed stored value.
  const [algorithm, saltHex, keyHex] = stored.split("$");
  if (algorithm !== "scrypt" || !saltHex || !keyHex) return false;

  const expected = Buffer.from(keyHex, "hex");
  const actual = await deriveKey(password, Buffer.from(saltHex, "hex"));
  // timingSafeEqual takes the same time whether the first or last byte differs, so response
  // timing can't leak how close a guess was. === on strings would stop at the first mismatch.
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
