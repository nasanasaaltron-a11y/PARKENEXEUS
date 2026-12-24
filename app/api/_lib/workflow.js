import demoFacilities from "../../../backend/data/facilities.demo.json" with { type: "json" };
import { getRequiredSigningSecret } from "../../../backend/src/auth.js";
import { createWorkflowRepositoryFromEnv } from "../../../backend/src/repository-factory.js";
import { isDemoAccessAllowed } from "../../../backend/src/security.js";
import { createWorkflowService } from "../../../backend/src/workflow-service.js";

const { repo, status: workflowStatus } = createWorkflowRepositoryFromEnv(process.env);

const workflowService = createWorkflowService({
  repo,
  getSigningSecret: () => getRequiredSigningSecret(process.env),
});

export function getRepository() {
  return repo;
}

export function getWorkflowStatus() {
  return workflowStatus;
}

export function getWorkflowService() {
  return workflowService;
}

export async function getWorkflowHealth() {
  if (!workflowStatus.configured || !repo) {
    return {
      configured: false,
      reachable: false,
      mode: workflowStatus.mode,
      reason: workflowStatus.reason,
    };
  }
  try {
    const ping = await workflowService.checkHealth();
    return {
      configured: true,
      reachable: ping?.ok === true,
      mode: workflowStatus.mode,
      reason: null,
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      mode: "database_unreachable",
      reason: err?.message || "Production database is unreachable or unmigrated",
    };
  }
}

export async function getPublicStore() {
  const allowDemo = isDemoAccessAllowed(process.env);
  return workflowService.buildPublicStore({
    demoFacilities: allowDemo ? demoFacilities : [],
    allowDemo,
  });
}
