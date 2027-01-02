import { buildPushPayload } from "npm:@block65/webcrypto-web-push@2.0.0";
import { createHandler } from "./worker.mjs";

Deno.serve(createHandler(Deno.env, buildPushPayload));
