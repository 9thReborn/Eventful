import { Router } from "express";
import { authenticate, requireRole } from "../../middleware/auth";
import * as events from "./events.controller";

export const eventsRouter = Router();
const creatorOnly = [authenticate, requireRole("creator")];

// Public: anyone can browse events (eventees "see all events they can attend").
eventsRouter.get("/", events.list);

// ORDER MATTERS: "/mine" must be registered before "/:idOrSlug". Express tries routes in
// order, and "/:idOrSlug" would otherwise match "mine" as a slug and return 404.
eventsRouter.get("/mine", ...creatorOnly, events.mine);
eventsRouter.get("/:idOrSlug", events.getOne);

eventsRouter.post("/", ...creatorOnly, events.create);
eventsRouter.patch("/:id", ...creatorOnly, events.update);
eventsRouter.delete("/:id", ...creatorOnly, events.remove);
