import { hashPassword, verifyPassword } from "../../src/lib/password";

describe("password hashing", () => {
  it("verifies the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash).toMatch(/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    await expect(verifyPassword("correct horse battery", hash)).resolves.toBe(
      true,
    );
    await expect(verifyPassword("wrong", hash)).resolves.toBe(false);
  });

  it("salts every hash, so the same password gives different hashes", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });

  it("returns false (no crash) for a malformed stored hash", async () => {
    await expect(verifyPassword("x", "not-a-hash")).resolves.toBe(false);
  });
});
