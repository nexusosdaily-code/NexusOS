import type { Express } from "express";
import { CHANNEL_LAB_API, isChannelScenario, runChannelLab } from "@shared/wls-channel-lab";

/** Built-in, bounded, read-only demo: no request data is compiled or executed. */
export function registerWlsChannelLabRoute(app: Express) {
  app.get(`${CHANNEL_LAB_API}/:scenario`, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const scenario = req.params.scenario;
    if (!isChannelScenario(scenario)) return res.status(404).json({ error: "Unknown channel lab scenario." });
    return res.json(runChannelLab(scenario));
  });
}
