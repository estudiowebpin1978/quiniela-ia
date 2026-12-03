# Azure Deployment Plan

## Status

Blocked - Azure subscription not accessible

## 1. Scope

- Requested outcome: Deploy the production application to Azure.
- Existing project mode: MODIFY - existing Next.js application with a production Dockerfile.

## 2. Requirements

- Environment: Production
- Deployment target: Azure App Service for Linux, using the existing Dockerfile
- Region: To be confirmed
- Subscription: To be confirmed
- Scale target: Small production workload; initial App Service Linux plan and autoscaling to be finalized during provisioning

## 3. Workspace Analysis

- Repository scan: Complete
- Application components: Next.js 16 application, Supabase, Redis, scheduled jobs, web push, optional external AI/payment/email integrations
- Runtime and dependencies: Node.js 22, npm, Docker
- Health endpoint: `/api/live`
- Existing deployment conventions: Docker-based Railway deployment instructions exist but Azure infrastructure will be generated for Azure

## 4. Recipe

- Deployment recipe: AZD with Bicep or Azure CLI fallback
- Execution owner: azure-deploy after azure-prepare and azure-validate

## 5. Architecture

- Azure services: Azure App Service for Linux, App Service Plan, Application Insights, Log Analytics
- Secrets: Supabase and integration secrets supplied through App Service application settings, not committed to source control
- Infrastructure files: `azure.yaml`, `infra/main.bicep`, `infra/main.parameters.json`

## 6. Decisions

- Generate Azure deployment artifacts for the existing Dockerized Next.js application.
- Preserve the existing repository and uncommitted changes.
- Confirm subscription and region before provisioning.
- Do not commit or expose secret values.

## 7. Validation Proof

- Not yet validated
