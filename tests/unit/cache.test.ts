import { cached, MemoryCache, type Cache } from "../../src/lib/cache";

describe("MemoryCache", () => {
  afterEach(() => jest.useRealTimers());

  it("returns stored values until their TTL passes", async () => {
    jest.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    const cache = new MemoryCache();
    await cache.set("k", "v", 60);
    expect(await cache.get("k")).toBe("v");
    jest.setSystemTime(new Date("2026-01-01T00:01:01Z")); // 61 s later
    expect(await cache.get("k")).toBeNull();
  });

  it("incr counts up from zero", async () => {
    const cache = new MemoryCache();
    expect(await cache.incr("v")).toBe(1);
    expect(await cache.incr("v")).toBe(2);
  });
});

describe("cached()", () => {
  it("runs the loader once, then serves later calls from the cache", async () => {
    const store = new MemoryCache();
    const load = jest.fn(async () => ({ n: 42 }));
    expect(await cached("k", 60, load, store)).toEqual({ n: 42 });
    expect(await cached("k", 60, load, store)).toEqual({ n: 42 });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not cache a loader that throws (e.g. a 404)", async () => {
    const store = new MemoryCache();
    await expect(
      cached(
        "k",
        60,
        async () => {
          throw new Error("not found");
        },
        store,
      ),
    ).rejects.toThrow();
    expect(await store.get("k")).toBeNull();
  });

  it("fails open: if the cache itself errors, the loader's value is still returned", async () => {
    const broken: Cache = {
      get: async () => {
        throw new Error("redis down");
      },
      set: async () => {
        throw new Error("redis down");
      },
      del: async () => {},
      incr: async () => 0,
    };
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    await expect(cached("k", 60, async () => "from db", broken)).resolves.toBe(
      "from db",
    );
    expect(warn).toHaveBeenCalled();
  });
});

// Type-level tests (checked by `npm run typecheck`, not by Jest):
// @ts-expect-error: a Date would come back from the cache as a string, so it's rejected
void cached("k", 1, async () => ({ when: new Date() }), new MemoryCache());
