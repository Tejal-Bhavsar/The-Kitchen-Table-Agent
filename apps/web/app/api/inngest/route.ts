import { serve } from "inngest/next";
import { inngest } from "@kta/worker";
import { workerFunctions } from "../../../lib/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Inngest calls this endpoint to run the queued workflows (D-007). */
const handler = serve({ client: inngest, functions: workerFunctions() });

export const { GET, POST, PUT } = handler;
