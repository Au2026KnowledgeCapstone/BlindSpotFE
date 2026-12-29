import React from "react";
import type { JiraNotice } from "@/features/requirements";
import { RequirementsContent } from "./requirements-content";

type SearchParams = Record<string, string | string[] | undefined>;
function noticeFromQuery(query: SearchParams): JiraNotice | undefined {
  if (query.jira === "cancelled") return { status: "cancelled" };
  if (query.jira === "error") return { status: "error", ...(typeof query.reason === "string" && { reason: query.reason }) };
  if (query.jira !== "success") return undefined;
  const count = (value: string | string[] | undefined) => typeof value === "string" && /^\d{1,3}$/.test(value) ? Number(value) : null;
  const created = count(query.created), skipped = count(query.skipped), needs = count(query.needs_clarification);
  if (created === null || skipped === null || needs === null) return undefined;
  return { status: "success", result: { created, skipped, needs_clarification: needs, limited: query.limited === "True" } };
}

export default async function RequirementsPage({
  params, searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { projectId } = await params;
  const notice = noticeFromQuery(await searchParams);
  return <RequirementsContent projectId={projectId} {...(notice && { jiraNotice: notice })} />;
}
