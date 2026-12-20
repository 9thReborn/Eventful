import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { verifyAccessToken } from "../modules/auth/tokens";

/** What the rest of the app needs from real-time delivery: "push this to that user". */
export interface Realtime {
  emitToUser(userId: string, event: string, payload: unknown): void;
}

/** For tests, and for a worker running without the HTTP server: drops messages. */
export const noRealtime: Realtime = { emitToUser: () => {} };

/**
 * Socket.IO on the same HTTP server (and port) as the API.
 *
 * Auth: the client sends its access token in the handshake (`io(url, { auth: { token } })`).
 * A middleware verifies it with the same verifyAccessToken() the REST API uses, so there's one
 * definition of "logged in". Invalid tokens are refused before the connection opens.
 *
 * Delivery: each socket joins a room named after its user, `user:<id>`. emitToUser() sends to
 * that room, which reaches every tab and device the user has open, without tracking socket ids.
 *
 * Scaling note: rooms live in this process's memory. With several instances you'd add the
 * Socket.IO Redis adapter so an emit from one instance reaches sockets on the others.
 */
export function attachRealtime(
  httpServer: HttpServer,
  corsOrigin: string,
): Realtime & { close(): Promise<void> } {
  const io = new Server(httpServer, { cors: { origin: corsOrigin } });

  io.use((socket, next) => {
    const token: unknown = socket.handshake.auth.token;
    try {
      if (typeof token !== "string") throw new Error("missing token");
      const claims = verifyAccessToken(token);
      socket.data.userId = claims.sub;
      next();
    } catch {
      next(new Error("unauthorized")); // the client receives a connect_error with this message
    }
  });

  io.on("connection", (socket) => {
    void socket.join(`user:${String(socket.data.userId)}`);
  });

  return {
    emitToUser: (userId, event, payload) => {
      io.to(`user:${userId}`).emit(event, payload);
    },
    close: () => new Promise((resolve) => void io.close(() => resolve())),
  };
}
