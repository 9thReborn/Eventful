import jwt from "jsonwebtoken";
import {
  signAccessToken,
  verifyAccessToken,
} from "../../src/modules/auth/tokens";
import { AppError } from "../../src/utils/AppError";

const SECRET = process.env.JWT_ACCESS_SECRET as string;

describe("access tokens", () => {
  it("round-trips the claims", () => {
    const token = signAccessToken({ sub: "user-1", role: "creator" });
    expect(verifyAccessToken(token)).toEqual({
      sub: "user-1",
      role: "creator",
    });
  });

  it("rejects a token signed with another secret", () => {
    const forged = jwt.sign(
      { sub: "user-1", role: "creator" },
      "some-other-secret-of-32-chars-xx",
    );
    expect(() => verifyAccessToken(forged)).toThrow(AppError);
  });

  it("rejects a correctly signed token whose claims have the wrong shape", () => {
    // Signature is valid, but role isn't one of ours. A cast would have let this through.
    const odd = jwt.sign({ sub: "user-1", role: "admin" }, SECRET);
    expect(() => verifyAccessToken(odd)).toThrow("Invalid access token");
  });

  it("rejects an expired token", () => {
    const expired = jwt.sign(
      { sub: "u", role: "eventee", exp: Math.floor(Date.now() / 1000) - 10 },
      SECRET,
    );
    expect(() => verifyAccessToken(expired)).toThrow(
      "Invalid or expired access token",
    );
  });
});
