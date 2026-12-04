"use client";

import { useQuery } from "@tanstack/react-query";
import { workspaceApi } from "@/features/workspace";

export function useRunLogs(projectId: string, environmentId: string | undefined, runId: string, active: boolean) {
  return useQuery({
    queryKey: ["workspace", projectId, "runs", environmentId, runId, "logs"],
    queryFn: () => workspaceApi.getRunLogs(projectId, environmentId!, runId),
    enabled: !!environmentId,
    refetchInterval: active ? 2000 : false,
    retry: false,
  });
}
