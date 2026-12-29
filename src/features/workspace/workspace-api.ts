import { telemetryFetch } from "@/shared/lib/telemetry-fetch";
import { z } from "zod";
import { backendAuth } from "@/features/auth";

const uuid = z.uuid();
const project = z.object({ id: uuid, name: z.string(), owner_id: uuid, role: z.enum(["owner", "admin", "member"]).optional(), description: z.string().optional().default(""), organization_id: uuid.nullable().optional(), created_at: z.string() });
const member = z.object({ user_id: uuid, display_name: z.string(), role: z.enum(["owner", "admin", "member"]) });
const invitation = z.object({ id: uuid, project_id: uuid, email: z.email(), role: z.enum(["admin", "member"]), invited_by: uuid, expires_at: z.string(), created_at: z.string() });
const memberInvite = invitation;
const notice = z.object({ id: uuid, message: z.string(), read_at: z.string().nullable(), created_at: z.string() });
const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), next_cursor: z.string().nullable().optional() });
const projectPage = page(project);
const memberPage = page(member);
const invitationPage = page(invitation);
const memberInvitationPage = page(memberInvite);
const noticePage = page(notice);
const application = z.object({ id: uuid, project_id: uuid, name: z.string() });
const environment = z.object({ id: uuid, project_id: uuid, application_id: uuid.optional(), name: z.string(), kind: z.string(), base_url: z.string(), has_credentials: z.boolean(), revision: z.number(), verified_at: z.string().nullable() });
const workspace = z.object({ applications: page(application), environments: page(environment) });
const applicationReply = application.extend({ project_id: uuid.optional() });
const environmentReply = environment.extend({ project_id: uuid.optional(), application_id: uuid.optional() });
const discoveryStatus = z.enum(["queued", "running", "finished", "failed", "cancelled", "interrupted", "stale"]);
const discovery = z.object({
  id: uuid, project_id: uuid, environment_id: uuid, revision: z.number().int(), status: discoveryStatus,
  progress: z.object({ actions_completed: z.number().int().default(0), states_discovered: z.number().int().default(0), queue_remaining: z.number().int().default(0), current_step: z.string().nullable().optional(), steps: z.array(z.unknown()).default([]) }).default({ actions_completed: 0, states_discovered: 0, queue_remaining: 0, steps: [] }),
  usage: z.object({ input_tokens: z.number().int().default(0), output_tokens: z.number().int().default(0), amount_usd: z.union([z.number(), z.string()]).default(0), model: z.string().nullable().optional() }).default({ input_tokens: 0, output_tokens: 0, amount_usd: 0 }),
  application_map: z.record(z.string(), z.unknown()).nullable().optional(),
  evidence: z.array(z.object({ id: z.uuid(), media_type: z.string(), sha256: z.string(), step_index: z.number().int().nullable(), url: z.string() })).default([]),
  error: z.string().nullable().optional(), created_at: z.string(), completed_at: z.string().nullable().optional(),
});
const applicationPage = page(application);
const environmentPage = page(environment);
const workspaceReply = z.object({ applications: applicationPage.optional(), environments: environmentPage.optional() }); const nameSchema = z.string().trim().min(1).max(120); const urlSchema = z.url().max(2048); const environmentKind = z.enum(["development", "staging", "production"]); const credentialReference = z.string().max(200).optional();

// Mirrors BlindSpotBE app/schemas/requirements.py. Fields stay snake_case here
// (the raw wire shape); map-requirement.ts converts to the camelCase domain type.
const acceptanceCriterion = z.object({ id: z.string().nullable().optional(), text: z.string().min(1).max(2000), position: z.number().int().default(0) });
const requirementCategory = z.enum(["functional", "ux", "data", "performance", "security"]);
const requirementPriority = z.enum(["critical", "high", "medium", "low"]);
const approvalStatus = z.enum(["draft", "needs_clarification", "approved"]);
const requirementSource = z.object({ kind: z.enum(["manual", "imported", "jira"]).default("manual"), document_name: z.string().nullable().optional(), document_role: z.enum(["brd", "srs", "design_spec"]).nullable().optional(), excerpt: z.string().nullable().optional(), char_start: z.number().nullable().optional(), char_end: z.number().nullable().optional(), warnings: z.array(z.string()).default([]), jira_site: z.string().nullable().optional(), jira_issue_key: z.string().nullable().optional(), jira_issue_type: z.enum(["Epic", "Story"]).nullable().optional(), jira_parent_key: z.string().nullable().optional() });
const latestResult = z.object({ run_id: uuid, verdict: z.enum(["pass", "fail", "inconclusive"]), completed_at: z.string() }).nullable();
const requirement = z.object({ id: uuid, project_id: uuid, title: z.string(), description: z.string(), category: requirementCategory, priority: requirementPriority, approval_status: approvalStatus, acceptance_criteria: z.array(acceptanceCriterion), source: requirementSource, latest_result: latestResult.optional(), created_at: z.string(), updated_at: z.string() });
const requirementPage = page(requirement);

// Mirrors BlindSpotBE app/schemas/identity.py Dashboard. Two groups answering
// different questions: `requirements` counts coverage (latest result per
// requirement), `runs` counts executions (each completed run by its worst
// result). Project-wide, spanning every environment.
const count = z.number().int();
const dashboardRequirements = z.object({ total_requirements: count, approved_requirements: count, requirements_tested: count, requirements_passed: count, requirements_failed: count, requirements_inconclusive: count, requirements_untested: count });
const dashboardRuns = z.object({ total_runs: count, runs_passed: count, runs_failed: count, runs_inconclusive: count });
const dashboard = z.object({ requirements: dashboardRequirements, runs: dashboardRuns });
const importResult = z.object({ import_id: uuid, documents: z.array(z.object({ id: uuid, role: z.enum(["brd", "srs", "design_spec"]), filename: z.string(), sha256: z.string() })), requirements: z.array(requirement), warnings: z.array(z.string()).default([]) });
const jiraImportResult = z.object({ created: z.number().int().nonnegative(), skipped: z.number().int().nonnegative(), needs_clarification: z.number().int().nonnegative(), limited: z.boolean().default(false) });
const jiraAuthorization = z.object({ authorization_url: z.url().refine((value) => { const url = new URL(value); return url.origin === "https://auth.atlassian.com" && url.pathname === "/authorize" && !url.username && !url.password; }) });
const requirementsPath = (projectId: string, rid?: string) => `${workspacePath(projectId)}/requirements${rid ? `/${uuid.parse(rid)}` : ""}`;

// Mirrors BlindSpotBE docs/openapi.json Run/Result/CriterionAssessment/Evidence/Action.
const runStatus = z.enum(["queued", "running", "completed", "failed", "cancelled"]);
const runEngine = z.enum(["mvp", "graph", "stub"]);
const verdict = z.enum(["pass", "fail", "inconclusive"]);
const classification = z.enum(["criteria_satisfied", "criteria_violated", "locator_failure", "environment_failure", "execution_error"]);
const criterionSource = z.enum(["ai", "objective", "engine"]);
const evidenceType = z.enum(["screenshot", "page_text", "log"]);
const actionOutcome = z.enum(["completed", "stopped"]);
const requirementSnapshot = z.object({ id: z.string(), title: z.string(), description: z.string().default(""), criteria: z.array(z.record(z.string(), z.string())).default([]) });
const run = z.object({ id: uuid, run_number: z.number().int(), project_id: uuid, environment_id: uuid, status: runStatus, cancel_requested: z.boolean().default(false), engine: runEngine.nullable().optional(), requirement_snapshots: z.array(requirementSnapshot), requested_by: uuid, queued_at: z.string(), started_at: z.string().nullable().optional(), completed_at: z.string().nullable().optional(), action_count: z.number().int().default(0), estimated_cost_usd: z.number().nullable().optional(), error: z.string().nullable().optional() });
const runTraceLog = z.object({ id: z.number().int(), sequence: z.number().int(), occurred_at: z.string(), step: z.string(), status: z.enum(["started", "succeeded", "failed", "info"]), message: z.string(), duration_ms: z.number().int().nullable().optional(), requirement_index: z.number().int().nullable().optional(), action_index: z.number().int().nullable().optional(), action_type: z.string().nullable().optional(), host: z.string().nullable().optional(), endpoint: z.string().nullable().optional(), http_status: z.number().int().nullable().optional(), error_type: z.string().nullable().optional() });
const runTraceLogs = z.object({ items: z.array(runTraceLog) });
const criterionAssessment = z.object({ criterion_id: z.string(), criterion_text: z.string(), verdict, rationale: z.string(), source: criterionSource, cited_evidence_ids: z.array(z.string()).default([]) });
const evidence = z.object({ id: z.string(), type: evidenceType, media_type: z.string().nullable().optional(), observation_id: z.string().nullable().optional(), sha256: z.string().nullable().optional(), captured_at: z.string().nullable().optional() });
const resultAction = z.object({ index: z.number().int(), kind: z.string(), description: z.string(), outcome: actionOutcome, evidence_id: z.string().nullable().optional() });
const result = z.object({ id: uuid, run_id: uuid, requirement_id: uuid, requirement_title: z.string(), verdict, classification, observed_behavior: z.string(), criterion_assessments: z.array(criterionAssessment), actions: z.array(resultAction), evidence: z.array(evidence), duration_ms: z.number().nullable().optional() });
const requirementIds = z.array(uuid).min(1, "Select at least one requirement.").max(10, "Select at most ten requirements.");
const runsPath = (projectId: string, environmentId: string, runId?: string) => `${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}/runs${runId ? `/${uuid.parse(runId)}` : ""}`;
export type LoginCredentials = { username: string; password: string; username_selector?: string; password_selector?: string; submit_selector?: string };
type EnvironmentInput = { application_id: string; name: string; kind: string; base_url: string; credential_reference?: string; credentials?: LoginCredentials };

function workspacePath(projectId: string) { return `/projects/${uuid.parse(projectId)}`; }

export class WorkspaceApiError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) { super(message); }
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener("abort", abort);
    const finish = (action: () => void) => { if (settled) return; settled = true; cleanup(); action(); };
    const abort = () => finish(() => reject(signal.reason ?? new DOMException("Aborted", "AbortError")));
    if (signal.aborted) { abort(); return; }
    signal.addEventListener("abort", abort, { once: true });
    promise.then((value) => finish(() => resolve(value)), (error: unknown) => finish(() => reject(error)));
  });
}

async function responseError(response: Response, signal: AbortSignal) {
  let error: { code?: string | undefined; message?: string | undefined } | undefined;
  try { error = z.object({ error: z.object({ code: z.string().optional(), message: z.string().optional() }) }).parse(await withAbort(response.json(), signal)).error; } catch { /* Ignore untrusted error bodies. */ }
  const message = response.status === 401 ? "Sign in to open your workspace." : response.status === 403 ? "You do not have permission for this action." : error?.message ?? "The request could not be completed. Retry.";
  return new WorkspaceApiError(response.status, error?.code, message);
}

function validOrigin(value: string) {
  try {
    const url = new URL(value);
    const local = url.protocol === "http:" && url.hostname === "localhost";
    return !url.username && !url.password && !url.search && !url.hash && url.pathname === "/" && (url.protocol === "https:" || local) ? url.origin : null;
  } catch { return null; }
}
function baseUrl() {
  const value = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (!value) throw new WorkspaceApiError(0, undefined, "Workspace service is not configured.");
  const origin = validOrigin(value);
  if (!origin) throw new WorkspaceApiError(0, undefined, "Workspace service URL is invalid. Use localhost for development.");
  return origin;
}

// A retried write must reuse its caller's key so BE replays the original
// instead of doing the work twice. BE allows 1 to 128 nonblank characters.
const idempotencyKeySchema = z.string().trim().min(1).max(128);

// FormData must set its own Content-Type so the browser appends the boundary.
function writeHeaders(body: unknown, idempotencyKey?: string) {
  return {
    ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }),
    "X-CSRF-Protection": "1",
    ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
  };
}

async function recoverForRead(signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    // A cancelled read stops waiting without cancelling recovery shared by other requests.
    return await withAbort(backendAuth.getUser(), signal);
  } catch {
    signal.throwIfAborted();
    throw new WorkspaceApiError(503, "session_unavailable", "Unable to verify your session. Retry.");
  }
}

// eslint-disable-next-line complexity -- Keep fetch deadline, cancellation, response validation and cleanup atomic.
async function request<T>(path: string, method: "GET" | "POST" | "PATCH", schema: z.ZodType<T>, body?: unknown, signal?: AbortSignal, timeoutMs = 15000, idempotencyKey?: string): Promise<T> {
  const base = baseUrl();
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const options: RequestInit = {
      method, credentials: "include", cache: "no-store", signal: controller.signal,
      ...(method !== "GET" ? { headers: writeHeaders(body, idempotencyKey), body: body instanceof FormData ? body : JSON.stringify(body ?? {}) } : {}),
    };
    const url = `${base}${path}`;
    let response = await telemetryFetch(url, options);
    if (method === "GET" && response.status === 401 && await recoverForRead(controller.signal)) {
      controller.signal.throwIfAborted();
      response = await telemetryFetch(url, options);
      if (response.status === 401) {
        throw new WorkspaceApiError(401, "workspace_unauthorized", "Your session was verified, but the workspace request was rejected. Retry.");
      }
    }
    if (!response.ok) throw await responseError(response, controller.signal);
    const raw = await withAbort(response.json(), controller.signal);
    try { return schema.parse(raw); }
    catch { throw new WorkspaceApiError(502, undefined, "Invalid workspace service response."); }
  } catch (error) {
    if (error instanceof WorkspaceApiError) throw error;
    throw new WorkspaceApiError(0, undefined, "Workspace service unavailable. Retry.");
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}

const MAX_COLLECTION_PAGES = 20;
// eslint-disable-next-line complexity -- Cursor repeat and page-limit guards are required for bounded collection reads.
async function collection<T extends z.ZodType>(path: string, schema: T, maxPages = MAX_COLLECTION_PAGES) {
  const items: z.infer<T>[] = [];
  const cursors = new Set<string>();
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_COLLECTION_PAGES) throw new RangeError("Collection page limit must be between 1 and 20.");
  let cursor: string | null | undefined;
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    const separator = path.includes("?") ? "&" : "?";
    const result = await request(`${path}${cursor ? `${separator}cursor=${encodeURIComponent(cursor)}` : ""}`, "GET", page(schema));
    items.push(...result.items);
    cursor = result.next_cursor;
    if (!cursor) return items;
    if (cursors.has(cursor)) throw new WorkspaceApiError(502, "pagination_cursor_repeated", "Workspace service repeated a collection cursor.");
    cursors.add(cursor);
  }
  if (cursor) throw new WorkspaceApiError(502, "pagination_limit_reached", "Workspace collection exceeds the supported page limit.");
  return items;
}

export const workspaceApi = {
  async identity() { const user = await backendAuth.getUser(); if (!user) throw new WorkspaceApiError(401, undefined, "Sign in to open your workspace."); return user; },
  projectWorkspace: async (projectId: string, signal?: AbortSignal) => { const result = await request(`${workspacePath(projectId)}/workspace`, "GET", workspaceReply, undefined, signal); return { applications: result.applications?.items ?? [], environments: result.environments?.items ?? [] }; },
  listEnvironments: (projectId: string) => collection(`${workspacePath(projectId)}/environments`, environmentPage.shape.items.element),
  createApplication: (projectId: string, name: string) => request(`${workspacePath(projectId)}/applications`, "POST", applicationReply, { name: nameSchema.parse(name) }).then((result) => ({ ...result, project_id: result.project_id ?? uuid.parse(projectId) })),
  createEnvironment: (projectId: string, args: EnvironmentInput) => request(`${workspacePath(projectId)}/environments`, "POST", environmentReply, { application_id: uuid.parse(args.application_id), name: nameSchema.parse(args.name), kind: environmentKind.parse(args.kind), base_url: urlSchema.parse(args.base_url), ...(args.credential_reference ? { credential_reference: credentialReference.parse(args.credential_reference) } : {}), ...(args.credentials ? { credentials: args.credentials } : {}) }).then((result) => ({ ...result, project_id: result.project_id ?? uuid.parse(projectId), application_id: result.application_id ?? uuid.parse(args.application_id) })),
  updateEnvironment: (projectId: string, environmentId: string, changes: { name?: string; kind?: string; base_url?: string; credentials?: LoginCredentials | null }) => request(`${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}`, "PATCH", environmentReply, changes),
  updateEnvironmentCredentials: (projectId: string, environmentId: string, credentials: LoginCredentials) => request(`${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}`, "PATCH", environmentReply, { credentials }),
  verifyEnvironment: (projectId: string, environmentId: string) => request(`${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}/verify`, "POST", z.object({ status: z.string() }), {}, undefined, 120000),
  startDiscovery: (projectId: string, environmentId: string) => request(`${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}/discoveries`, "POST", discovery, {}),
  getDiscovery: (projectId: string, environmentId: string, discoveryId: string, signal?: AbortSignal) => request(`${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}/discoveries/${uuid.parse(discoveryId)}`, "GET", discovery, undefined, signal),
  cancelDiscovery: (projectId: string, environmentId: string, discoveryId: string) => request(`${workspacePath(projectId)}/environments/${uuid.parse(environmentId)}/discoveries/${uuid.parse(discoveryId)}/cancel`, "POST", discovery, {}),
  discoveryEvidenceUrl: (path: string) => {
    if (!path.startsWith("/projects/")) throw new WorkspaceApiError(0, undefined, "Discovery evidence URL is invalid.");
    return `${baseUrl()}${path}`;
  },
  runEventsUrl: (projectId: string, environmentId: string, runId: string) => `${baseUrl()}${runsPath(projectId, environmentId, runId)}/events`,
  runLiveViewUrl: (projectId: string, environmentId: string, runId: string) => `${baseUrl()}${runsPath(projectId, environmentId, runId)}/live`,
  projects: () => collection("/projects", projectPage.shape.items.element),
  project: (projectId: string) => request(`/projects/${uuid.parse(projectId)}`, "GET", project),
  myInvitations: () => collection("/invitations?limit=50", invitationPage.shape.items.element),
  notifications: () => collection("/notifications?unread=true", noticePage.shape.items.element),
  members: (projectId: string) => collection(`/projects/${uuid.parse(projectId)}/members`, memberPage.shape.items.element),
  invitations: (projectId: string) => collection(`/projects/${uuid.parse(projectId)}/invitations`, memberInvitationPage.shape.items.element),
  createProject: (args: { name: string; description?: string }) => request("/projects", "POST", project, args),
  invite: (projectId: string, email: string, role: "admin" | "member") => request(`/projects/${uuid.parse(projectId)}/invitations`, "POST", memberInvite, { email, role }),
  acceptInvitation: async (invitationId: string) => { await request(`/invitations/${uuid.parse(invitationId)}/accept`, "POST", member, {}); return { error: null }; },
  markNotificationRead: async (notificationId: string) => { await request(`/notifications/${uuid.parse(notificationId)}`, "PATCH", z.unknown(), { read: true }); return { error: null }; },
  requirements: (projectId: string) => collection(requirementsPath(projectId), requirementPage.shape.items.element),
  // One read for every summary figure. The alternative is a results request
  // per run, which is unbounded in the number of runs a project has.
  projectDashboard: (projectId: string, signal?: AbortSignal) => request(`${workspacePath(projectId)}/dashboard`, "GET", dashboard, undefined, signal),
  // Pass a key that is stable across retries of the same document set: BE
  // replays a completed import and never double-inserts drafts for a reused key.
  importRequirements: (projectId: string, documents: FormData, idempotencyKey?: string) => request(`${workspacePath(projectId)}/imports`, "POST", importResult, documents, undefined, 120000, idempotencyKey === undefined ? undefined : idempotencyKeySchema.parse(idempotencyKey)),
  authorizeJiraImport: (projectId: string, args: { site: string; project_key: string; acceptance_field?: string }) => request(`${workspacePath(projectId)}/imports/jira/authorize`, "POST", jiraAuthorization, args),
  importJiraCsv: (projectId: string, form: FormData) => request(`${workspacePath(projectId)}/imports/jira/csv`, "POST", jiraImportResult, form, undefined, 60000),
  createRequirement: (projectId: string, args: { title: string; description?: string; category?: string; priority?: string; acceptanceCriteria?: string[] }) => request(requirementsPath(projectId), "POST", requirement, { title: args.title, description: args.description ?? "", category: args.category ?? "functional", priority: args.priority ?? "medium", acceptance_criteria: (args.acceptanceCriteria ?? []).map((text, position) => ({ text, position })) }),
  updateRequirement: (projectId: string, requirementId: string, args: { title: string; description: string; category?: string; priority?: string; acceptanceCriteria: { id?: string; text: string }[] }) => request(requirementsPath(projectId, requirementId), "PATCH", requirement, { title: args.title, description: args.description, ...(args.category ? { category: args.category } : {}), ...(args.priority ? { priority: args.priority } : {}), acceptance_criteria: args.acceptanceCriteria.map((criterion, position) => ({ ...criterion, position })) }),
  approveRequirement: (projectId: string, requirementId: string, approved = true) => request(`${requirementsPath(projectId, requirementId)}/approval`, "POST", requirement, { approved }),
  createRun: (projectId: string, environmentId: string, requirementIdList: string[]) => request(runsPath(projectId, environmentId), "POST", run, { requirement_ids: requirementIds.parse(requirementIdList) }),
  listRuns: (projectId: string, environmentId: string) => collection(runsPath(projectId, environmentId), run),
  getRun: (projectId: string, environmentId: string, runId: string) => request(runsPath(projectId, environmentId, runId), "GET", run),
  getRunLogs: (projectId: string, environmentId: string, runId: string) => request(runsPath(projectId, environmentId, runId) + "/logs", "GET", runTraceLogs),
  cancelRun: (projectId: string, environmentId: string, runId: string) => request(`${runsPath(projectId, environmentId, runId)}/cancel`, "POST", z.object({ status: z.enum(["cancelled", "cancellation_requested"]) })),
  listResults: (projectId: string, environmentId: string, runId: string) => collection(`${runsPath(projectId, environmentId, runId)}/results`, result),
  getResult: (projectId: string, environmentId: string, runId: string, resultId: string) => request(`${runsPath(projectId, environmentId, runId)}/results/${uuid.parse(resultId)}`, "GET", result),
  evidenceUrl: (evidenceId: string) => `${baseUrl()}/evidence/${encodeURIComponent(z.string().min(1).parse(evidenceId))}`,
};
export type WorkspaceApiTypes = { Dashboard: z.infer<typeof dashboard>; Environment: z.infer<typeof environment>; Discovery: z.infer<typeof discovery>; Application: z.infer<typeof application>; ImportResult: z.infer<typeof importResult>; JiraImportResult: z.infer<typeof jiraImportResult>; Project: z.infer<typeof project>; Member: z.infer<typeof member>; Invitation: z.infer<typeof invitation>; Notice: z.infer<typeof notice>; Requirement: z.infer<typeof requirement>; Run: z.infer<typeof run>; RunTraceLog: z.infer<typeof runTraceLog>; Result: z.infer<typeof result>; CriterionAssessment: z.infer<typeof criterionAssessment>; Evidence: z.infer<typeof evidence>; ResultAction: z.infer<typeof resultAction> };
