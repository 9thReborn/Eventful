import { Router } from "express";
import { authenticate, requireRole } from "../../middleware/auth";
import * as controller from "./analytics.controller";

export const analyticsRouter = Router();
analyticsRouter.use(authenticate, requireRole("creator")); // creators only, for every route below

analyticsRouter.get("/overview", controller.overview); // all-time totals
analyticsRouter.get("/events", controller.events); // one row per event
analyticsRouter.get("/events/:id", controller.event); // one event, with daily sales and hourly check-ins
