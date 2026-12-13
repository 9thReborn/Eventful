import { Router } from "express";
import { databaseState, type DbState } from "../../lib/db";
import type { ApiSuccess } from "../../types/api";

interface HealthPayload {
  status: "ok";
  uptimeSeconds: number;
  database: DbState;
}

// Router only, no controller or service: there's no business logic here.
// The layers are there to separate concerns. A file with nothing in it adds nothing.
export const healthRouter = Router();

// Liveness: "is the process up?" Render polls this. It stays 200 when the DB is down:
// restarting the process wouldn't fix a database outage.
healthRouter.get('/', (_req, res) => {
  const body: ApiSuccess<HealthPayload> = {
    data: { status: 'ok', uptimeSeconds: Math.round(process.uptime()), database: databaseState() },
  };
  res.json(body);
});