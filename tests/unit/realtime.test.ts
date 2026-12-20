import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { attachRealtime } from "../../src/lib/realtime";
import { signAccessToken } from "../../src/modules/auth/tokens";

// A real HTTP server on a random port with Socket.IO attached, and real clients connecting to it.
let server: http.Server;
let realtime: ReturnType<typeof attachRealtime>;
let url: string;
const sockets: Socket[] = [];

beforeAll(async () => {
  server = http.createServer();
  realtime = attachRealtime(server, "*");
  await new Promise<void>((resolve) => server.listen(0, resolve)); // port 0 = any free port
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => sockets.splice(0).forEach((s) => s.disconnect()));
afterAll(() => realtime.close());

function client(token?: string): Socket {
  const socket = connect(url, {
    auth: token ? { token } : {},
    transports: ["websocket"],
    reconnection: false,
  });
  sockets.push(socket);
  return socket;
}

const once = <T>(socket: Socket, event: string) =>
  new Promise<T>((resolve) => socket.once(event, resolve));

describe("realtime (Socket.IO)", () => {
  it("delivers a message to every connection of the target user, and only to them", async () => {
    const userA = signAccessToken({
      sub: "64b7f0f0f0f0f0f0f0f0f0a1",
      role: "eventee",
    });
    const userB = signAccessToken({
      sub: "64b7f0f0f0f0f0f0f0f0f0b2",
      role: "eventee",
    });
    const phone = client(userA);
    const laptop = client(userA);
    const someoneElse = client(userB);
    await Promise.all([
      once(phone, "connect"),
      once(laptop, "connect"),
      once(someoneElse, "connect"),
    ]);

    const leaked = jest.fn();
    someoneElse.on("notification", leaked);
    const received = Promise.all([
      once(phone, "notification"),
      once(laptop, "notification"),
    ]);
    realtime.emitToUser("64b7f0f0f0f0f0f0f0f0f0a1", "notification", {
      title: "Hello",
    });

    expect(await received).toEqual([{ title: "Hello" }, { title: "Hello" }]);
    await new Promise((r) => setTimeout(r, 50));
    expect(leaked).not.toHaveBeenCalled();
  });

  it("refuses connections without a valid access token", async () => {
    const noToken = await once<Error>(client(), "connect_error");
    expect(noToken.message).toBe("unauthorized");
    const badToken = await once<Error>(client("not-a-jwt"), "connect_error");
    expect(badToken.message).toBe("unauthorized");
  });
});
