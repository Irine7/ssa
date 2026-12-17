import { randomUUID } from "node:crypto";
import { replayAdvanced, replayImport, replayImported, replayNext } from "@ssa/contracts/replay";
import { reviewAction, reviewChanged, reviewQuery } from "@ssa/contracts/review";
import * as v1 from "@ssa/contracts/v1";
import { connect, createIntent } from "@ssa/db";
import { advanceReplay, importReplay } from "@ssa/db/replay";
import { changeReview } from "@ssa/db/review";
import { requestVerification, workerReady } from "@ssa/db/worker";
import { parseAmount } from "@ssa/domain";
import { validAccount } from "@ssa/stellar";
import { loadCapture } from "../../../../src/capture.ts";
import { exportEvidence } from "../../../../src/evidence.ts";
import { readExceptions } from "../../../../src/exceptions.ts";
import { describeRun, listRuns, readOrders, readSummary } from "../../../../src/queries.ts";
import { authorize, browserSession, localAccess, readBody, reject } from "../../../../src/security.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
let client: ReturnType<typeof connect> | undefined;
const readOptions = { isolationLevel: "RepeatableRead" } as const;

function parse<T>(schema: { safeParse: (input: unknown) => { success: true; data: T } | { success: false } }, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success) reject(422, "INVALID_INPUT");
  return result.data;
}

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function parseJson(raw: string): unknown {
  try { return JSON.parse(raw); } catch { reject(400, "INVALID_JSON"); }
}

async function handle(request: Request) {
  const requestId = randomUUID();
  try {
    const secret = localAccess(request);
    if (!process.env.DATABASE_URL) reject(503, "DATABASE_UNAVAILABLE");
    const db = client ??= connect(process.env.DATABASE_URL);
    const url = new URL(request.url);
    const path = url.pathname;
    const base = v1.prefix + "/runs";
    const now = new Date(Math.floor(Date.now() / 1000) * 1000);
    const query = Object.fromEntries(url.searchParams);
    if (url.searchParams.size !== Object.keys(query).length) reject(422, "INVALID_INPUT");
    const post = request.method === "POST";
    if (!post && path === v1.prefix + "/health") {
      await db.$queryRaw`SELECT 1`;
      if (!await workerReady(db, now)) reject(503, "WORKER_NOT_READY");
      return json(v1.health.parse({ status: "READY", database: "READY", worker: "READY" }));
    }
    const importing = path === v1.prefix + "/replay/import";
    const advancing = /^\/api\/v1\/runs\/([^/]+)\/replay\/next$/.exec(path);
    if (post && (importing || advancing)) {
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      const raw = await readBody(request);
      authorize(request, secret, path, raw, importing);
      const input = parseJson(raw);
      if (importing) {
        const { captureId } = parse(replayImport, input);
        const result = replayImported.parse(await importReplay(db, loadCapture(captureId)));
        return json(result, 201, { Location: base + "/" + result.runId + "/intents/" + result.intentId });
      }
      parse(replayNext, input);
      const runId = parse(v1.id, advancing?.[1]);
      const key = parse(v1.key, request.headers.get("idempotency-key"));
      return json(replayAdvanced.parse(await advanceReplay(db, runId, key, loadCapture)));
    }
    const evidence = /^\/api\/v1\/runs\/([^/]+)\/intents\/([^/]+)\/evidence$/.exec(path);
    if (!post && evidence) {
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      const runId = parse(v1.id, evidence[1]);
      const id = parse(v1.id, evidence[2]);
      const document = await db.$transaction(tx => exportEvidence(tx, runId, id), readOptions);
      return json(document, 200, { "Content-Disposition": 'attachment; filename="' + id + '-evidence.json"' });
    }
    const verify = /^\/api\/v1\/runs\/([^/]+)\/intents\/([^/]+)\/verify$/.exec(path);
    if (post && verify) {
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      const runId = parse(v1.id, verify[1]);
      const intentId = parse(v1.id, verify[2]);
      const raw = await readBody(request);
      authorize(request, secret, path, raw, false);
      const { txHash } = parse(v1.verifyHash, parseJson(raw));
      const check = await requestVerification(db, runId, intentId, txHash, now);
      const checkUrl = base + "/" + runId + "/checks/" + check.id;
      return json(v1.verificationQueued.parse({ checkId: check.id, status: "QUEUED", url: checkUrl }),
        202, { Location: checkUrl });
    }
    const check = /^\/api\/v1\/runs\/([^/]+)\/checks\/([^/]+)$/.exec(path);
    if (!post && check) {
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      const runId = parse(v1.id, check[1]);
      const id = parse(v1.id, check[2]);
      const row = await db.verificationRequest.findUnique({ where: { runId_id: { runId, id } } });
      if (!row) reject(404, "NOT_FOUND");
      return json(v1.verificationCheck.parse({
        checkId: row.id, intentId: row.intentId, txHash: row.txHash, status: row.status,
        result: row.result, requestedAt: row.requestedAt.toISOString().replace(".000Z", "Z")
      }));
    }
    const action = /^\/api\/v1\/runs\/([^/]+)\/exceptions\/([^/]+)\/actions$/.exec(path);
    if (post && action) {
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      const runId = parse(v1.id, action[1]);
      const id = parse(v1.id, action[2]);
      const raw = await readBody(request);
      authorize(request, secret, path, raw, false);
      const item = await changeReview(db, runId, id, parse(reviewAction, parseJson(raw)), now);
      return json(reviewChanged.parse({
        id: item.id, version: item.version, status: item.status,
        resolvedAt: item.resolvedAt?.toISOString().replace(".000Z", "Z") ?? null
      }));
    }
    const exceptions = /^\/api\/v1\/runs\/([^/]+)\/exceptions(?:\/([^/]+))?$/.exec(path);
    if (!post && exceptions) {
      const runId = parse(v1.id, exceptions[1]);
      const id = exceptions[2] ? parse(v1.id, exceptions[2]) : undefined;
      if (id && url.searchParams.size) reject(422, "INVALID_INPUT");
      const filters = parse(reviewQuery, query);
      return json(await db.$transaction(tx => readExceptions(tx, runId, filters, id), readOptions));
    }
    const route = /^\/api\/v1\/runs\/([^/]+)\/(summary|intents)(?:\/([^/]+))?$/.exec(path);
    if (path !== base && !route) reject(404, "NOT_FOUND");
    const runId = route ? parse(v1.id, route[1]) : null;
    if (post) {
      if (route && (route[2] !== "intents" || route[3])) reject(404, "NOT_FOUND");
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      const raw = await readBody(request);
      authorize(request, secret, path, raw, path === base);
      const body = parseJson(raw);
      if (!runId) {
        const input = parse(v1.bootstrap, body);
        if (!validAccount(input.destination) || !validAccount(input.asset.issuer)) reject(422, "INVALID_ACCOUNT");
        const row = await db.run.create({ data: {
          mode: input.mode, merchantG: input.destination, issuerG: input.asset.issuer,
          assetCode: input.asset.code, startedAt: now, asOf: now, coverage: "DEGRADED"
        } });
        return json(describeRun(row), 201);
      }
      const input = parse(v1.createOrder, body);
      const key = parse(v1.key, request.headers.get("idempotency-key"));
      const saved = await createIntent(db, {
        runId, key, externalId: input.externalId, expectedUnits: parseAmount(input.amount),
        dueAt: new Date(input.dueAt), createdAt: now
      });
      return json(v1.instruction.parse(saved), 201);
    }
    if (!runId) {
      const page = await listRuns(db, parse(v1.runQuery, query), now);
      return json(page, 200, browserSession(secret));
    }
    if (route?.[2] === "summary") {
      if (route[3]) reject(404, "NOT_FOUND");
      if (url.searchParams.size) reject(422, "INVALID_INPUT");
      return json(await db.$transaction(tx => readSummary(tx, runId), readOptions));
    }
    const id = route?.[3] ? parse(v1.id, route[3]) : undefined;
    if (id && url.searchParams.size) reject(422, "INVALID_INPUT");
    const filter = parse(v1.orderQuery, query);
    return json(await db.$transaction(tx => readOrders(tx, runId, filter, id), readOptions));
  } catch (error) {
    const failure = error as { status?: number; code?: string };
    const known = failure?.status && [400, 403, 404, 409, 413, 422, 429, 503].includes(failure.status);
    const duplicate = failure?.code === "P2002";
    const status = known ? failure.status! : duplicate ? 409 : 503;
    const code = known ? failure.code! : duplicate ? "RESOURCE_EXISTS" : "SERVICE_UNAVAILABLE";
    return json(v1.error.parse({ requestId, error: { code, message: code.toLowerCase().replaceAll("_", " ") } }), status);
  }
}

export const GET = handle;
export const POST = handle;
